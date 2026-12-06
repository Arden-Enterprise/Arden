import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArdenDataRepository } from "../db/repository.js";
import { decodeNotificationCursor, type NotificationType } from "./contracts.js";
import type { NotificationStore } from "./store.js";
import { signNotificationReaderToken, type NotificationRealtimeConfiguration } from "./realtime.js";

const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const unavailableItem = "This item is no longer available.";
const messages: Record<Exclude<NotificationType, "DOCUMENT_SHARED_PERSONAL" | "DOCUMENT_SHARED_GROUP"
  | "PUBLICATION_EXPIRING" | "PUBLICATION_RENEWAL_ON_BEHALF" | "DOCUMENT_SHARED_DIRECT" | "MAINTENANCE_CASE_UPDATED"
  | "DOCUMENT_INSPECTED" | "PUBLICATION_WITHDRAWN" | "ADMIN_DEPARTMENT_CHANGED" | "MEMBER_REMOVED">, string> = {
  REVIEW_REQUESTED: "A submission needs your review.",
  REVIEW_APPROVED: "Your request was approved.",
  REVIEW_REJECTED: "Your request was rejected.",
  PUBLICATION_ACTIVE: "Your document was published.",
  PUBLICATION_FAILED: "Your document couldn’t be published.",
  PRIMARY_DEPARTMENT_CHANGED: "Your primary department changed.",
  REVIEWER_GRANT_CREATED: "You received review access.",
  REVIEWER_GRANT_REVOKED: "A review permission was removed.",
};

function shareMessage(name: string | undefined, title: string | undefined, fallback: string) {
  return `${name ?? "A colleague"} shared ${title ? `“${title}”` : fallback} with you.`;
}

export function registerNotificationRoutes(app: FastifyInstance, input: {
  repository: ArdenDataRepository;
  store?: NotificationStore;
  requestActor: (request: FastifyRequest, reply: FastifyReply) => Promise<{
    userId: string; email: string; fullName: string | null; emailVerified: boolean;
  } | null>;
  realtime: NotificationRealtimeConfiguration | null;
}) {
  const { repository, store, realtime } = input;
  app.get<{ Params: { organizationId: string }; Querystring: { cursor?: string; unreadOnly?: boolean; limit?: number } }>(
    "/api/v1/organizations/:organizationId/notifications", {
      schema: {
        params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
        querystring: { type: "object", additionalProperties: false,
          properties: { cursor: { type: "string", maxLength: 180 }, unreadOnly: { type: "boolean" }, limit: { type: "integer", minimum: 1, maximum: 50 } } },
      },
    }, async (request, reply) => {
      const actor = await input.requestActor(request, reply);
      if (!actor) return;
      if (!store) return reply.code(503).send({ error: { code: "NOTIFICATIONS_UNAVAILABLE", message: "Notifications are unavailable." } });
      let cursor;
      try { cursor = decodeNotificationCursor(request.query.cursor); }
      catch { return reply.code(400).send({ error: { code: "INVALID_CURSOR", message: "The notification page cursor is invalid." } }); }
      const unreadOnly = request.query.unreadOnly === true;
      const reviewResourceIds = await store.listReviewRequestResourceIds(actor.userId,
        request.params.organizationId, unreadOnly);
      if (reviewResourceIds === null) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      const visibleReviews = await repository.listAssignedReviewsForSubmissions(actor.userId,
        request.params.organizationId, reviewResourceIds);
      if (visibleReviews === null) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      const visibleReviewIds = visibleReviews.map(item => item.submissionId);
      const page = await store.list(actor.userId, request.params.organizationId, {
        cursor, unreadOnly, limit: request.query.limit ?? 30, visibleReviewIds,
      });
      if (!page) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      const outcomeSubmissionIds = [...new Set(page.items
        .filter(item => ["REVIEW_APPROVED", "REVIEW_REJECTED", "PUBLICATION_ACTIVE", "PUBLICATION_FAILED"].includes(item.type))
        .map(item => item.resourceId))];
      const ownedSubmissionIds = await repository.listOwnedKnowledgeSubmissionIds(actor.userId,
        request.params.organizationId, outcomeSubmissionIds);
      const ownedIds = new Set(ownedSubmissionIds ?? []);
      const sharedPublicationIds = [...new Set(page.items
        .filter(item => item.type === "DOCUMENT_SHARED_PERSONAL" || item.type === "DOCUMENT_SHARED_GROUP")
        .map(item => item.resourceId))];
      const readablePublicationIds = sharedPublicationIds.length
        ? await repository.listReadableCurrentPublicationIds(actor.userId, request.params.organizationId, sharedPublicationIds)
        : [];
      if (readablePublicationIds === null) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      const readablePublications = new Set(readablePublicationIds);
      // Decision 0034: a direct-share notice keeps its title and target only while the item is still shared with the reader.
      const hasDirectShares = page.items.some(item => item.type === "DOCUMENT_SHARED_DIRECT");
      const readableSharedItems = new Set(hasDirectShares && repository.directShares
        ? (await repository.directShares.listSharedWithMe(actor.userId, request.params.organizationId) ?? []).map(item => item.id) : []);
      // Decision 0032: renewal notices keep their details only while the member is still responsible for the document.
      const renewalDocumentIds = new Set(page.items
        .filter(item => item.type === "PUBLICATION_EXPIRING" || item.type === "PUBLICATION_RENEWAL_ON_BEHALF")
        .map(item => item.resourceId));
      const responsibleStates = new Map((renewalDocumentIds.size
        ? (await repository.listPublicationRenewalState(actor.userId, request.params.organizationId) ?? [])
          .filter(state => renewalDocumentIds.has(state.documentId)) : []).map(state => [state.documentId, state]));
      return reply.header("cache-control", "no-store").send({
        ...page,
        items: page.items.map(item => {
          if (item.type === "REVIEW_REQUESTED") return { id: item.id, type: item.type, message: messages[item.type],
            createdAt: item.createdAt, readAt: item.readAt, target: { view: "review-queue", id: item.resourceId } };
          if (item.type === "REVIEW_APPROVED" || item.type === "REVIEW_REJECTED"
            || item.type === "PUBLICATION_ACTIVE" || item.type === "PUBLICATION_FAILED") {
            const visible = ownedIds.has(item.resourceId);
            const approval = item.type === "REVIEW_APPROVED" ? item.approval : undefined;
            const message = approval?.readersNarrowed
              ? `“${approval.title}” was approved with a narrower reader scope. Compare Submitted readers and Approved readers in My Contributions.`
              : messages[item.type];
            const target = approval?.readersNarrowed ? { view: "contribution", documentId: approval.documentId } : { view: "knowledge" };
            return { id: item.id, type: item.type, message: visible ? message : unavailableItem,
              createdAt: item.createdAt, readAt: item.readAt, ...(visible ? { target } : {}) };
          }
          if (item.type === "DOCUMENT_SHARED_PERSONAL" || item.type === "DOCUMENT_SHARED_GROUP") {
            const visible = readablePublications.has(item.resourceId);
            const message = visible
              ? shareMessage(item.sharedByName, item.publicationTitle, "a document")
              : unavailableItem;
            return { id: item.id, type: item.type, message,
              createdAt: item.createdAt, readAt: item.readAt,
              ...(visible ? { target: { view: "knowledge", publicationId: item.resourceId } } : {}) };
          }
          if (item.type === "DOCUMENT_SHARED_DIRECT") {
            const visible = readableSharedItems.has(item.resourceId);
            const message = visible
              ? `${shareMessage(item.sharedByName, item.publicationTitle, "a private item")} Not reviewed.`
              : unavailableItem;
            return { id: item.id, type: item.type, message, createdAt: item.createdAt, readAt: item.readAt,
              ...(visible ? { target: { view: "shared-item", itemId: item.resourceId } } : {}) };
          }
          if (item.type === "PUBLICATION_EXPIRING" || item.type === "PUBLICATION_RENEWAL_ON_BEHALF") {
            const state = responsibleStates.get(item.resourceId);
            const visible = state !== undefined;
            const title = item.publicationTitle ?? "a document";
            const message = !visible ? unavailableItem
              : item.type === "PUBLICATION_EXPIRING"
                ? `${title} ${item.expiresOn ? `expires on ${item.expiresOn}` : "is expiring soon"}.`
                : `${item.sharedByName ?? "A colleague"} requested a renewal for ${title}.${item.requestReason ? ` Reason: ${item.requestReason}` : ""}`;
            // The author goes to My Contributions, where they renew or approve/reject an on-behalf renewal (0032).
            const target = state?.isAuthor ? { view: "contribution", documentId: item.resourceId } : { view: "knowledge" };
            return { id: item.id, type: item.type, message, createdAt: item.createdAt, readAt: item.readAt,
              ...(visible ? { target } : {}) };
          }
          // Decision 0041 B3/B4: the recipient is the author (or Root), so the stored title and reason stay theirs to see.
          if (item.type === "DOCUMENT_INSPECTED" || item.type === "PUBLICATION_WITHDRAWN") {
            const name = item.sharedByName ?? "An administrator";
            const title = item.publicationTitle ? `“${item.publicationTitle}”` : "your document";
            const reason = item.requestReason ? ` Reason: ${item.requestReason}` : "";
            const message = item.type === "DOCUMENT_INSPECTED" ? `${name} opened ${title}.${reason}`
              : `${name} withdrew ${title}.${reason}`;
            return { id: item.id, type: item.type, message, createdAt: item.createdAt, readAt: item.readAt,
              target: { view: "contribution", documentId: item.resourceId } };
          }
          if (item.type === "ADMIN_DEPARTMENT_CHANGED") {
            return { id: item.id, type: item.type, createdAt: item.createdAt, readAt: item.readAt,
              message: `${item.sharedByName ?? "An administrator"} changed their own primary department.` };
          }
          // Decision 0050: only Root receives this notice, so the member's name and the reason stay theirs to see.
          if (item.type === "MEMBER_REMOVED") {
            const reason = item.requestReason ? ` Reason: ${item.requestReason}` : "";
            return { id: item.id, type: item.type, createdAt: item.createdAt, readAt: item.readAt,
              message: `${item.sharedByName ?? "An administrator"} removed ${item.publicationTitle ?? "a member"} from the organization.${reason}` };
          }
          if (item.type === "MAINTENANCE_CASE_UPDATED") {
            return { id: item.id, type: item.type, createdAt: item.createdAt, readAt: item.readAt,
              message: item.maintenance?.message ?? unavailableItem,
              ...(item.maintenance && (item.maintenance.documentHandoff || item.resourceType === "MAINTENANCE_CASE") ? {
                target: item.maintenance.documentHandoff
                  ? { view: "contribution", documentId: item.resourceId, openDraft: true,
                    ...(item.maintenance.correction ? { correction: item.maintenance.correction } : {}),
                    ...(item.maintenance.correctionRequestId ? { correctionRequestId: item.maintenance.correctionRequestId } : {}) }
                  : { view: item.maintenance.reporter ? "reported-case" : "maintenance-case", caseId: item.resourceId },
              } : {}) };
          }
          return { id: item.id, type: item.type, message: messages[item.type], createdAt: item.createdAt, readAt: item.readAt };
        }),
      });
    });

  app.patch<{ Params: { organizationId: string; notificationId: string } }>(
    "/api/v1/organizations/:organizationId/notifications/:notificationId/read", {
      schema: { params: { type: "object", required: ["organizationId", "notificationId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, notificationId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const actor = await input.requestActor(request, reply);
      if (!actor) return;
      if (!store) return reply.code(503).send({ error: { code: "NOTIFICATIONS_UNAVAILABLE", message: "Notifications are unavailable." } });
      const result = await store.markRead(actor.userId, request.params.organizationId, request.params.notificationId);
      if (result === null || result === false) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The notification is unavailable." } });
      return reply.code(204).send();
    });

  app.post<{ Params: { organizationId: string } }>(
    "/api/v1/organizations/:organizationId/notifications/read-all", {
      schema: { params: { type: "object", required: ["organizationId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const actor = await input.requestActor(request, reply);
      if (!actor) return;
      if (!store) return reply.code(503).send({ error: { code: "NOTIFICATIONS_UNAVAILABLE", message: "Notifications are unavailable." } });
      const updated = await store.markAllRead(actor.userId, request.params.organizationId);
      if (updated === null) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      return { updated };
    });

  app.get<{ Params: { organizationId: string } }>(
    "/api/v1/organizations/:organizationId/notifications/realtime-credential", {
      schema: { params: { type: "object", required: ["organizationId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const actor = await input.requestActor(request, reply);
      if (!actor) return;
      if (!realtime) return reply.code(503).send({ error: { code: "REALTIME_UNAVAILABLE", message: "Notification updates are temporarily unavailable." } });
      const membership = await repository.requireActiveMembership(actor.userId, request.params.organizationId);
      if (!membership) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "The organization is unavailable." } });
      const credential = await signNotificationReaderToken(realtime, { userId: actor.userId,
        organizationId: request.params.organizationId, membershipId: membership.membershipId });
      return reply.header("cache-control", "no-store").send(credential);
    });
}
