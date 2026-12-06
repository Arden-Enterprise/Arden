import Fastify, { LogController, type FastifyError, type FastifyReply, type FastifyRequest } from "fastify";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, accountPasswordRequirementsMessage, compareLines, meetsAccountPasswordRequirements, parseSemanticDocument, plainTextToSemanticDocument, serializeSemanticDocument, validateSemanticDocument, semanticDocumentHasText, matchesPublicationScope, publicationScopes, suggestedKnowledgeType, type PublicationScope } from "@arden/domain";
import type { AuthProvider, AuthSessionTokens } from "./auth/provider.js";
import type { InvitationAccountAdmin, InvitationAccountStatus } from "./auth/invitation-account-admin.js";
import { SignInThrottle } from "./auth/sign-in-throttle.js";
import { ReviewerGrantConflictError, ReviewerGrantSelfError, type ArdenDataRepository, type DraftCursor, type DraftPatch,
  type DraftWrite, type PrivateDraft, type PublishedKnowledge, type ReviewerGrantInput, type SharedDraftPatch,
  type SharedKnowledgeDraft, type SharedKnowledgeSubmission, type GovernanceDocumentView, type StoredContentFields } from "./db/repository.js";
import { newSessionExpiry, readSessionExpiry, sealSession } from "./auth/session-timebox.js";
import type { PrivateContentStorage } from "./private-notes/content-storage.js";
import type { InvitationMailer } from "./email/smtp-mailer.js";
import { allKnowledgeClassifications, defaultKnowledgeClassification, type KnowledgeClassification } from "./knowledge/policy.js";
import { registerSystemConsoleRoutes } from "./system-console/routes.js";
import { createSystemActorResolver, registerSystemAuthRoutes } from "./system-auth/routes.js";
import { PasswordWorkLimiter } from "./system-auth/password.js";
import type { SystemAdministrationServices } from "./system-auth/services.js";
import type { SystemHealthProbe } from "./system-console/routes.js";
import type { AskArdenClient } from "./answers/ai-client.js";
import { registerAnswerRoutes } from "./answers/routes.js";
import type { JevRerankConfig } from "./answers/jev-rerank.js";
import { registerReaderSummaryRoutes } from "./reader-ai/routes.js";
import { registerReaderQuestionRoutes } from "./reader-ai/question-routes.js";
import { registerReaderCitationRoutes } from "./reader-ai/citation-routes.js";
import { registerPrivateNoteQuestion } from "./private-notes/question.js";
import { privateFeedbackTickets, registerPrivateFeedbackRoute } from "./private-notes/feedback.js";
import { registerWritingRoutes } from "./writing/routes.js";
import { visibleVersionText } from "./maintenance/version-text.js";
import { extractPdfComparisonText, type ComparableText } from "./knowledge/pdf-text.js";
import { registerDraftSummaryRoutes } from "./knowledge/draft-summary-routes.js";
import { registerReviewerAiRoutes } from "./knowledge/review-ai-routes.js";
import type { ReaderAiClient } from "./reader-ai/summary.js";
import { canRead, readerModes, type ReaderSelection, type TargetReadersInput } from "./target-readers/policy.js";
import { managementSchema, registerKnowledgeCatalogRoutes } from "./knowledge/catalog-routes.js";
import { registerNotificationRoutes } from "./notifications/routes.js";
import type { NotificationRealtimeConfiguration } from "./notifications/realtime.js";
import { sessionLiveUpdates } from "./notifications/session-live-updates.js";
import { controlledAnalysisAdapter, httpAnalysisAdapter } from "./maintenance/analysis.js";
import { httpSimilarityAdapter } from "./maintenance/similarity.js";
import { MaintenanceCaseService } from "./maintenance/case-service.js";
import { registerMaintenanceRoutes } from "./maintenance/routes.js";
import { registerPrivateOrganizationRoutes, representNoteSummary, representPrivateNote } from "./private-notes/organization-routes.js";
import { registerUploadedPdfRoutes } from "./knowledge/uploaded-pdf-routes.js";
import { registerDirectShareRoutes } from "./private-notes/direct-share-routes.js";
import { privateItemLiveUpdates } from "./private-notes/live-updates.js";
import { isNormalizedEmail } from "./email-address.js";
import { GraphProjectionService } from "./graph/graph-service.js";
import { DocumentRelationshipService } from "./graph/relationship-service.js";
import { registerGraphRoutes } from "./graph/graph-routes.js";
import { createRootGateway, registerRootRoutes } from "./root/routes.js";
import { registerOrganizationDeletionRoutes, type OrganizationDeletionCapability } from "./root/organization-deletion.js";
import { createSystemPasswordConfirmer } from "./system-auth/confirmation.js";
import { rootAccountEmail } from "./root/store.js";

const maxBodyBytes = 100_000;
const maxPdfBytes = 5 * 1024 * 1024;
const maxPdfBase64Length = Math.ceil(maxPdfBytes / 3) * 4;
/** Private PDF item uploads carry the file, its extracted text and metadata. */
const pdfItemBodyLimit = maxPdfBase64Length + maxBodyBytes * 6 + 4096;
const maxTitleCodePoints = 200;
const defaultListLimit = 50;
const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
type PublishingQuery = { limit?: string; cursor?: string };
type DraftsPublishingQuery = PublishingQuery & { scope?: "MY" | "DEPARTMENT" };
const publishingQuerySchema = { type: "object", additionalProperties: false, properties: {
  limit: { type: "string", pattern: "^(?:[1-9][0-9]?|100)$", maxLength: 3 },
  cursor: { type: "string", minLength: 1, maxLength: 1024 },
} };
const draftsPublishingQuerySchema = { type: "object", additionalProperties: false, properties: {
  ...publishingQuerySchema.properties,
  scope: { type: "string", enum: ["MY", "DEPARTMENT"] },
} };
// Decision 0013: legacy classification is optional input and no longer routes review.
const classificationSchema = { type: "string", enum: [...allKnowledgeClassifications] } as const;
/** Request shape for Target Readers (draft save) and approved readers (review decision). */
const targetReadersSchema = { type: "object", additionalProperties: false, required: ["mode"], properties: {
  mode: { type: "string", enum: [...readerModes] },
  departmentId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
  memberIds: { type: "array", maxItems: 500, items: { type: "string", pattern: uuidPattern } },
} } as const;

type AppDependencies = {
  checkDatabase: () => Promise<void>;
  auth: AuthProvider | null;
  /** Decision 0038: server-only invitation account routing; absent keeps the combined invitation screen. */
  invitationAccountAdmin?: InvitationAccountAdmin | null;
  authTrustedOrigins: string[];
  secureCookies: boolean;
  sessionSigningKey?: Buffer;
  /** Isolated System Admin stores on the dedicated `arden_system_auth` pool; absent means 503. */
  systemAdministration?: SystemAdministrationServices | null;
  /** Undefined when setup is not configured (production without ARDEN_SYSTEM_SETUP_TOKEN). */
  systemSetupToken?: string;
  /** Sanitized dependency probes for the System Console health report. */
  systemHealthProbe?: SystemHealthProbe;
  repository: ArdenDataRepository;
  storage: PrivateContentStorage;
  invitationMailer?: InvitationMailer | null;
  publicWebOrigin?: string | null;
  publicApiOrigin?: string | null;
  invitationDeliveryMode?: "email" | "local-test-no-email";
  askArden?: AskArdenClient | null;
  jevRerank?: JevRerankConfig;
  useUiSurfaceV3?: boolean;
  privateNoteAiOrganizations?: ReadonlySet<string>;
  reviewerAiOrganizations?: ReadonlySet<string>;
  draftSummaryAiOrganizations?: ReadonlySet<string>;
  readerAi?: ReaderAiClient | null;
  notificationRealtime?: NotificationRealtimeConfiguration | null;
  testActor?: SessionContext;
  /** ADR 0044: scheduling stays unavailable until purge and the AI fence exist, and whenever lifecycle mail is missing. */
  organizationDeletion?: OrganizationDeletionCapability;
};

type SessionContext = { userId: string; email: string; fullName: string | null; emailVerified: boolean;
  passwordSetupRequired?: boolean; sessionExpiresAt?: number };
// Decision 0013: classification defaults to INTERNAL. Review scope follows the proposed readers.
type CreateSharedDraftBody = { sourcePrivateVersionId: string; classification?: KnowledgeClassification };

export function buildApp(dependencies: AppDependencies) {
  const sessionKey = dependencies.sessionSigningKey ?? randomBytes(32);
  const signInThrottle = new SignInThrottle();
  const app = Fastify({
    // Explicit metadata-only operation events replace URL/IP-bearing automatic access logs.
    logController: new LogController({ disableRequestLogging: true }),
    logger: {
      // Recovery verification URLs can contain one-time credentials in the query string.
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: request.url.split("?", 1)[0],
            host: request.headers.host,
            remoteAddress: request.ip,
          };
        },
      },
      redact: {
        paths: ["req.headers.authorization", "req.headers.cookie", "req.body.password", "req.body.currentPassword", "req.body.newPassword",
          "req.body.setupToken", "req.body.token", "req.body.accessToken", "req.body.refreshToken", "res.headers.set-cookie"],
        censor: "[REDACTED]",
      },
    },
    bodyLimit: 128 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  });
  // Recheck tenant lifecycle just before emission, including handlers that read files or await AI
  // after their repository transaction. This preserves each service's normal access checks.
  app.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300 || payload == null
      || !request.routeOptions.url?.startsWith("/api/v1/organizations/:organizationId")) return payload;
    const organizationId = (request.params as { organizationId?: string } | undefined)?.organizationId;
    if (organizationId && await dependencies.repository.isOrganizationResponseClosed?.(organizationId)) {
      reply.code(404).removeHeader("Content-Disposition").removeHeader("Content-Length")
        .header("Cache-Control", "no-store").type("application/json");
      return JSON.stringify(safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.", request.id));
    }
    return payload;
  });
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    if (typeof body === "string" && body.trim().length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(body as string));
    } catch (error) {
      done(error as Error, undefined);
    }
  });
  // Decision 0041: an in-process forward from the Root route group carries Root's linked account; no client can
  // produce the per-process secret, so member sessions and external callers never take this branch.
  const rootGateway = createRootGateway();
  const requestActor = async (request: FastifyRequest, reply: FastifyReply): Promise<SessionContext | null> => {
    const rootActorId = request.headers[rootGateway.actorHeader];
    if (rootGateway.matches(request.headers[rootGateway.header]) && typeof rootActorId === "string") {
      return { userId: rootActorId, email: rootAccountEmail(rootActorId), fullName: null, emailVerified: true };
    }
    return requireAuthenticatedActor(request, reply, dependencies.auth, dependencies.secureCookies, sessionKey,
      dependencies.testActor);
  };
  registerKnowledgeCatalogRoutes(app, dependencies.repository.knowledgeCatalog, requestActor, uuidPattern,
    async (userId, organizationId, reviewId) => {
      const readers = (await dependencies.repository.getAssignedReview(userId, organizationId, reviewId))?.submission.proposedTargetReaders;
      return readers?.mode === "DEPARTMENT" ? readers.departmentId : null;
    });
  const readerSummary = registerReaderSummaryRoutes(
    app, dependencies.repository, dependencies.storage, dependencies.readerAi ?? null, requestActor, uuidPattern);
  registerAnswerRoutes(app, dependencies.repository, dependencies.askArden ?? null, requestActor, uuidPattern,
    { useUiSurfaceV3: dependencies.useUiSurfaceV3, jevRerank: dependencies.jevRerank, readerSummary,
      guidedForms: { storage: dependencies.storage, secret: sessionKey } });
  registerReaderQuestionRoutes(app, dependencies.repository, dependencies.storage, dependencies.askArden ?? null,
    requestActor, uuidPattern, dependencies.jevRerank);
  registerReaderCitationRoutes(app, dependencies.repository, dependencies.storage, dependencies.askArden ?? null,
    requestActor, uuidPattern);
  // Decision 0010 (2026-11-27): System Admin routes accept only the isolated System Admin
  // session; an ordinary member session never reaches them.
  const systemServices = dependencies.systemAdministration ?? null;
  const passwordWork = new PasswordWorkLimiter();
  registerSystemAuthRoutes(app, {
    store: systemServices?.auth,
    setupToken: dependencies.systemSetupToken,
    sessionKey,
    secureCookies: dependencies.secureCookies,
    passwordWork,
  });
  const systemActor = createSystemActorResolver(systemServices?.auth, sessionKey, dependencies.secureCookies);
  registerOrganizationDeletionRoutes(app, { store: systemServices?.organizationDeletion, systemActor,
    confirmPassword: createSystemPasswordConfirmer(systemServices?.auth, passwordWork),
    capability: dependencies.organizationDeletion ?? { schedulingEnabled: false, lifecycleMailAvailable: false } });
  const sessionLive = sessionLiveUpdates(dependencies.notificationRealtime ?? null, app.log);
  app.addHook("onClose", () => sessionLive.close());
  registerRootRoutes(app, { store: systemServices?.root, systemActor, gateway: rootGateway,
    onMembershipChanged: sessionLive.changed,
    createOrganization: (userId, email, fullName, setup, requestId, options) =>
      dependencies.repository.createOrganization(userId, email, fullName, setup, requestId, options),
    // The same limits as the organization upload routes registered below.
    uploadRoutes: [
      { method: "POST", path: "knowledge/drafts/pdf", bodyLimit: maxPdfBase64Length + 4096 },
      { method: "POST", path: "knowledge/uploaded-pdfs", bodyLimit: maxPdfBase64Length + 4096 },
      { method: "PATCH", path: "knowledge/drafts/:draftId", bodyLimit: maxPdfBase64Length + maxBodyBytes },
      { method: "POST", path: "private-workspace/drafts/pdf", bodyLimit: pdfItemBodyLimit },
      { method: "PUT", path: "private-workspace/drafts/:draftId/pdf", bodyLimit: pdfItemBodyLimit },
    ] });
  const privateAiOrganizations = dependencies.privateNoteAiOrganizations ?? new Set<string>();
  const feedbackTickets = privateFeedbackTickets(sessionKey);
  const ratePrivateAnswer = dependencies.repository.ratePrivateAnswer?.bind(dependencies.repository);
  registerPrivateNoteQuestion(app, dependencies.repository, dependencies.storage, dependencies.askArden ?? null,
    requestActor, uuidPattern, privateAiOrganizations, ratePrivateAnswer ? feedbackTickets.issue : undefined);
  registerPrivateFeedbackRoute(app, ratePrivateAnswer,
    requestActor, uuidPattern, privateAiOrganizations, feedbackTickets);
  registerWritingRoutes(app, dependencies.repository, dependencies.askArden ?? null,
    requestActor, uuidPattern, privateAiOrganizations);
  const reviewerAiOrganizations = dependencies.reviewerAiOrganizations ?? new Set<string>();
  registerReviewerAiRoutes(app, dependencies.repository, dependencies.storage, dependencies.askArden ?? null,
    requestActor, uuidPattern, reviewerAiOrganizations);
  const draftSummaryAiOrganizations = dependencies.draftSummaryAiOrganizations ?? new Set<string>();
  registerDraftSummaryRoutes(app, dependencies.repository, dependencies.storage, dependencies.askArden ?? null,
    requestActor, uuidPattern, draftSummaryAiOrganizations);
  registerSystemConsoleRoutes(app, systemServices?.console, systemActor, uuidPattern,
    dependencies.systemHealthProbe ?? (async () => ({
      auth: { status: "not_configured", latencyMs: null }, ardenAi: { status: "not_configured", latencyMs: null } })));
  registerNotificationRoutes(app, { repository: dependencies.repository,
    store: dependencies.repository.notifications, requestActor, realtime: dependencies.notificationRealtime ?? null });
  registerPrivateOrganizationRoutes(app, { store: dependencies.repository.privateOrganization,
    storage: dependencies.storage, requestActor, uuidPattern });
  registerUploadedPdfRoutes(app, { repository: dependencies.repository, storage: dependencies.storage, requestActor,
    uuidPattern, maxPdfBase64Length, decodePdf: decodePdfBase64 });
  const privateLive = privateItemLiveUpdates(dependencies.repository.directShares, dependencies.notificationRealtime ?? null, app.log);
  app.addHook("onClose", () => privateLive.close());
  if (dependencies.repository.directShares) {
    registerDirectShareRoutes(app, { store: dependencies.repository.directShares, storage: dependencies.storage, requestActor, uuidPattern,
      onChanged: dependencies.notificationRealtime ? privateLive.changed : undefined });
  }
  const graphRelationshipService = dependencies.repository.graphRelationships
    ? new DocumentRelationshipService(dependencies.repository.graphRelationships)
    : undefined;
  registerGraphRoutes(app, {
    service: dependencies.repository.graph ? new GraphProjectionService(dependencies.repository.graph) : undefined,
    relationshipService: graphRelationshipService,
    requestActor,
    uuidPattern,
  });
  const maintenanceMode = process.env.ARDEN_MAINTENANCE_ANALYSIS_ADAPTER;
  const maintenanceAdapter = maintenanceMode === "http" || maintenanceMode === "http-provider" || maintenanceMode === "http-provider-v3"
    ? httpAnalysisAdapter(process.env.ARDEN_AI_URL ?? "", process.env.ARDEN_AI_SERVICE_TOKEN ?? "",
      maintenanceMode === "http-provider-v3" ? "provider-v3" : maintenanceMode === "http-provider" ? "provider" : "controlled")
    : process.env.ARDEN_MAINTENANCE_ANALYSIS_ADAPTER === "controlled"
    ? async (request: Parameters<typeof controlledAnalysisAdapter>[0]) => {
      const delay = Number(process.env.ARDEN_MAINTENANCE_ANALYSIS_DELAY_MS ?? 0);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      return controlledAnalysisAdapter(request);
    } : null;
  const maintenanceSimilarityAdapter = maintenanceMode === "http-provider" || maintenanceMode === "http-provider-v3"
    ? httpSimilarityAdapter(process.env.ARDEN_AI_URL ?? "", process.env.ARDEN_AI_SERVICE_TOKEN ?? "")
    : null;
  const maintenanceService = dependencies.repository.maintenance
    ? new MaintenanceCaseService(dependencies.repository.maintenance, maintenanceAdapter, (error) => app.log.warn({
      operation: "MAINTENANCE_USAGE", errorType: error instanceof Error ? error.name : "Unknown" }, "AI telemetry write failed"), {
      reviewerAiOrganizations: maintenanceMode === "http-provider" || maintenanceMode === "http-provider-v3"
        ? reviewerAiOrganizations
        : undefined,
      asyncAnalysisWorker: true,
      similarityAdapter: maintenanceSimilarityAdapter,
    })
    : undefined;
  if (maintenanceService) {
    app.addHook("onClose", () => maintenanceService.close());
  }
  registerMaintenanceRoutes(app, maintenanceService, requestActor, uuidPattern);
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) {
      const isEmailError = error.validation.some((v) =>
        v.params?.format === "email" ||
        v.instancePath === "/email" ||
        (v.params as { missingProperty?: string } | undefined)?.missingProperty === "email"
      );
      if (isEmailError) {
        return reply.code(400).send(safeError("INVALID_EMAIL", "Enter a valid email address.", request.id));
      }
      const route = request.routeOptions.url;
      const passwordIssue = error.validation.find((issue) =>
        (issue.instancePath === "/password" || issue.instancePath === "/newPassword" || issue.instancePath === "/currentPassword")
        && (issue.keyword === "minLength" || issue.keyword === "maxLength")
      );
      if (passwordIssue?.keyword === "maxLength") {
        return reply.code(400).send(safeError("INVALID_PASSWORD", accountPasswordMaximumLengthMessage, request.id));
      }
      if (passwordIssue?.keyword === "minLength" && route !== "/api/v1/auth/sign-in" && passwordIssue.instancePath !== "/currentPassword") {
        const message = route === "/api/v1/auth/sign-up" || route === "/api/v1/auth/password"
          || route === "/api/v1/invitations/:token/account"
          ? accountPasswordRequirementsMessage : "Password must be at least 8 characters long.";
        return reply.code(400).send(safeError("INVALID_PASSWORD", message, request.id));
      }
      return reply.code(400).send(safeError("INVALID_REQUEST", "The request is invalid.", request.id));
    }
    if (error.statusCode === 413) {
      return reply.code(413).send(safeError("REQUEST_TOO_LARGE", "The request is too large.", request.id));
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send(safeError("INVALID_REQUEST", "The request is invalid.", request.id));
    }
    request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Request failed");
    return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
  });

  app.get("/api/health/live", async () => ({ status: "ok" }));

  app.get("/api/health/ready", async (_request, reply) => {
    try {
      await dependencies.checkDatabase();
      return { status: "ok" };
    } catch {
      reply.code(503);
      return { status: "unavailable" };
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method) &&
      request.url.startsWith("/api/v1/") && !hasTrustedOrigin(request, dependencies.authTrustedOrigins)) {
      return reply.code(403).send(safeError("UNTRUSTED_ORIGIN", "This request origin is not allowed.", request.id));
    }
  });

  app.post<{ Body: { email: string; password: string } }>("/api/v1/auth/sign-in", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["email", "password"],
        properties: {
          email: { type: "string", minLength: 3, maxLength: 320 },
          password: { type: "string", minLength: 1, maxLength: accountPasswordMaximumLength },
        },
      },
    },
  }, async (request, reply) => {
    if (!dependencies.auth) return authUnavailable(reply, request);
    const normalizedEmail = request.body.email.trim().toLowerCase();
    if (!isNormalizedEmail(normalizedEmail)) {
      return reply.code(400).send(safeError("INVALID_EMAIL", "Enter a valid email address.", request.id));
    }
    const locked = signInThrottle.state(normalizedEmail);
    if (locked) {
      reply.header("Retry-After", String(locked.retryAfterSeconds));
      return reply.code(429).send(safeError("TOO_MANY_ATTEMPTS", "Too many failed sign-in attempts. Wait a moment and try again.", request.id));
    }
    try {
      const result = await dependencies.auth.signIn({ email: normalizedEmail, password: request.body.password });
      signInThrottle.clear(normalizedEmail);
      setAuthCookies(reply, result.tokens, dependencies.secureCookies, sessionKey);
      return { authenticated: true };
    } catch (error) {
      if (error instanceof Error && error.message === "EMAIL_NOT_CONFIRMED") {
        return reply.code(403).send(safeError("EMAIL_NOT_CONFIRMED", "Your email address has not been confirmed yet. Please check your inbox for the confirmation link.", request.id));
      }
      if (error instanceof Error && error.message === "RATE_LIMITED") {
        reply.header("Retry-After", "30");
        return reply.code(429).send(safeError("TOO_MANY_ATTEMPTS", "Too many failed sign-in attempts. Wait a moment and try again.", request.id));
      }
      if (error instanceof Error && error.message === "INVALID_CREDENTIALS") {
        signInThrottle.recordFailure(normalizedEmail);
        return reply.code(401).send(safeError("INVALID_CREDENTIALS", "Email or password is incorrect.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Authentication provider sign-in failed");
      return authUnavailable(reply, request);
    }
  });

  app.get<{ Querystring: { client?: string } }>("/api/v1/auth/google/start", async (request, reply) => {
    if (!dependencies.auth?.startGoogleSignIn) return authUnavailable(reply, request);
    const client = request.query.client === "desktop" ? "desktop" : "web";
    const callbackOrigin = client === "desktop" ? dependencies.publicApiOrigin : dependencies.publicWebOrigin;
    if (!callbackOrigin) return authUnavailable(reply, request);
    try {
      const callbackUrl = `${callbackOrigin}/api/v1/auth/google/callback`;
      const result = await dependencies.auth.startGoogleSignIn(callbackUrl);
      const state = Buffer.from(JSON.stringify({ flowId: result.flowId, verifier: result.verifier, client }), "utf8").toString("base64url");
      if (state.length > 3000) throw new Error("INVALID_AUTH_RESPONSE");
      reply.header("set-cookie", oauthStateCookie(state, dependencies.secureCookies));
      return reply.redirect(result.url);
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Google sign-in could not be started");
      return authUnavailable(reply, request);
    }
  });

  app.get<{ Querystring: { code?: string; error?: string; error_description?: string; sb_flow_id?: string } }>(
    "/api/v1/auth/google/callback",
    async (request, reply) => {
      const state = readOAuthState(request.headers.cookie, dependencies.secureCookies);
      const fallbackClient = state?.client === "desktop" ? "desktop" : "web";
      const completeUrl = fallbackClient === "desktop"
        ? "/api/v1/auth/google/desktop-complete"
        : `${dependencies.publicWebOrigin ?? ""}/?auth=google`;
      if (!dependencies.auth?.completeGoogleSignIn || !state || request.query.error || !request.query.code ||
        request.query.sb_flow_id && request.query.sb_flow_id !== state.flowId) {
        reply.header("set-cookie", clearOAuthStateCookie(dependencies.secureCookies));
        return reply.redirect(`${completeUrl}${completeUrl.includes("?") ? "&" : "?"}status=error`);
      }
      try {
        const result = await dependencies.auth.completeGoogleSignIn(request.query.code, state.flowId, state.verifier);
        setAuthCookies(reply, result.tokens, dependencies.secureCookies, sessionKey,
          newSessionExpiry(), [clearOAuthStateCookie(dependencies.secureCookies)]);
        const suffix = `status=success${result.passwordSetupRequired ? "&setup=password" : ""}`;
        return reply.redirect(`${completeUrl}${completeUrl.includes("?") ? "&" : "?"}${suffix}`);
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Google sign-in callback failed");
        reply.header("set-cookie", clearOAuthStateCookie(dependencies.secureCookies));
        return reply.redirect(`${completeUrl}${completeUrl.includes("?") ? "&" : "?"}status=error`);
      }
    },
  );

  app.get("/api/v1/auth/google/desktop-complete", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send("<!doctype html><html><body>Authentication complete. You may return to Arden.</body></html>");
  });

  app.post<{ Body: { password: string } }>("/api/v1/auth/password", {
    schema: {
      body: { type: "object", additionalProperties: false, required: ["password"], properties: {
        password: { type: "string", minLength: 8, maxLength: accountPasswordMaximumLength },
      } },
    },
  }, async (request, reply) => {
    if (!dependencies.auth?.setInitialPassword) return authUnavailable(reply, request);
    const session = readBoundSession(request.headers.cookie, dependencies.secureCookies, sessionKey);
    if (!session) {
      clearAuthCookies(reply, dependencies.secureCookies);
      return reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
    }
    try {
      const resolution = await dependencies.auth.resolveSession(session.tokens);
      if (resolution.kind !== "authenticated") return reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
      if (Date.now() >= session.expiresAt * 1000) {
        clearAuthCookies(reply, dependencies.secureCookies);
        return reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
      }
      if (resolution.rotatedSession) setAuthCookies(reply, resolution.rotatedSession, dependencies.secureCookies,
        sessionKey, session.expiresAt);
      if (!resolution.passwordSetupRequired) return reply.code(409).send(safeError("PASSWORD_ALREADY_INITIALIZED", "This account already has a password.", request.id));
      if (!meetsAccountPasswordRequirements(request.body.password)) {
        return reply.code(400).send(safeError("INVALID_PASSWORD", accountPasswordRequirementsMessage, request.id));
      }
      await dependencies.auth.setInitialPassword(resolution.rotatedSession ?? session.tokens, request.body.password);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof Error && error.message === "PASSWORD_REJECTED") {
        return reply.code(400).send(safeError("PASSWORD_REJECTED", "Choose a stronger password and try again.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Initial password setup failed");
      return authUnavailable(reply, request);
    }
  });

  app.post<{ Body: { email: string; password: string; fullName: string; redirectTo?: string } }>("/api/v1/auth/sign-up", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["email", "password", "fullName"],
        properties: {
          email: { type: "string", minLength: 3, maxLength: 320 },
          password: { type: "string", minLength: 8, maxLength: accountPasswordMaximumLength },
          fullName: { type: "string", minLength: 1, maxLength: 200 },
          redirectTo: { type: "string", minLength: 1, maxLength: 2048 },
        },
      },
    },
  }, async (request, reply) => {
    if (!dependencies.auth) return authUnavailable(reply, request);
    try {
      let validatedRedirectTo: string | undefined;
      if (request.body.redirectTo) {
        try {
          const parsed = new URL(request.body.redirectTo);
          const trusted = dependencies.authTrustedOrigins.includes(parsed.origin) ||
            (dependencies.publicWebOrigin && new URL(dependencies.publicWebOrigin).origin === parsed.origin);
          if (trusted) {
            validatedRedirectTo = request.body.redirectTo;
          }
        } catch {
          // ignore malformed redirectTo
        }
      }

      let pendingInviteToken: string | undefined;
      if (validatedRedirectTo) {
        try {
          const parsed = new URL(validatedRedirectTo);
          const match = /^\/invite\/([A-Za-z0-9_-]{43})\/?$/.exec(parsed.pathname);
          if (match) pendingInviteToken = match[1];
        } catch {}
      }

      const normalizedEmail = request.body.email.trim().toLowerCase();
      if (!isNormalizedEmail(normalizedEmail)) {
        return reply.code(400).send(safeError("INVALID_EMAIL", "Enter a valid email address.", request.id));
      }

      const normalizedFullName = request.body.fullName.trim();
      if (!normalizedFullName) {
        return reply.code(400).send(safeError("INVALID_FULL_NAME", "Enter your name.", request.id));
      }

      if (!meetsAccountPasswordRequirements(request.body.password)) {
        return reply.code(400).send(safeError("INVALID_PASSWORD", accountPasswordRequirementsMessage, request.id));
      }

      try {
        await dependencies.auth.signUp({
          email: normalizedEmail,
          password: request.body.password,
          fullName: normalizedFullName,
          redirectTo: validatedRedirectTo,
        });
      } catch (error) {
        // Preserve the same confirmation response for an existing account.
        if (!(error instanceof Error) || error.message !== "USER_ALREADY_EXISTS") throw error;
      }
      if (pendingInviteToken) {
        reply.header("set-cookie", pendingInvitationCookie(pendingInviteToken, dependencies.secureCookies));
      }
      return reply.code(202).send({
        status: "check_email",
        message: "If account setup can proceed, check your email for confirmation. Then return to this invitation and sign in to accept it.",
      });
    } catch (error) {
      if (error instanceof Error && error.message === "SIGNUP_REJECTED") {
        return reply.code(400).send(safeError("ACCOUNT_SETUP_UNAVAILABLE", "Account setup could not be completed. Try a different password or sign in.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Supabase sign-up failed");
      return authUnavailable(reply, request);
    }
  });

  app.post<{ Body: { email: string } }>("/api/v1/auth/forgot-password", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["email"],
        properties: {
          email: { type: "string", minLength: 3, maxLength: 320 },
        },
      },
    },
  }, async (request, reply) => {
    if (!dependencies.auth?.resetPasswordForEmail) return authUnavailable(reply, request);
    const normalizedEmail = request.body.email.trim().toLowerCase();
    if (!isNormalizedEmail(normalizedEmail)) {
      return reply.code(400).send(safeError("INVALID_EMAIL", "Enter a valid email address.", request.id));
    }
    const checkEmailResponse = {
      status: "recovery_sent",
      message: "If an account with this email exists, check your inbox for a reset link. Another link may take time.",
    };
    try {
      const origin = request.headers.origin || dependencies.publicWebOrigin || "http://127.0.0.1:5180";
      await dependencies.auth.resetPasswordForEmail(normalizedEmail, `${origin}/reset-password`);
      return reply.code(202).send(checkEmailResponse);
    } catch (error) {
      if (error instanceof Error && (error.message === "RESET_RATE_LIMITED" || error.message === "RESET_REQUEST_REJECTED")) {
        // Provider client rejections can depend on account existence, so keep this response identical to success.
        request.log.warn({ providerRejection: error.message, requestId: request.id }, "Password reset provider request rejected");
        return reply.code(202).send(checkEmailResponse);
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Password reset request failed");
      return reply.code(503).send(safeError("RESET_UNAVAILABLE", "A reset link could not be requested right now. Try again later.", request.id));
    }
  });

  // Only a provider-verified recovery link can authorize an access/refresh-token reset.
  // The short-lived proof stays in the browser that opened the verification link.
  const recoveryProofKey = createHmac("sha256", sessionKey).update("arden:recovery-proof:v1").digest();
  const recoveryProofSeconds = 600;
  const recoveryCookieName = dependencies.secureCookies ? "__Host-arden_recovery" : "arden_recovery";
  const recoveryCookie = (value: string, maxAge: number) =>
    recoveryCookieName + "=" + value + "; Path=/; HttpOnly; SameSite=Lax" +
    (dependencies.secureCookies ? "; Secure" : "") + "; Max-Age=" + maxAge;
  const recoverySignature = (access: string, refresh: string, expires: number) =>
    createHmac("sha256", recoveryProofKey).update(JSON.stringify([access, refresh, expires])).digest("hex");
  const hasRecoveryProof = (header: string | undefined, access: string, refresh: string): boolean => {
    if (!header || header.length > 8192) return false;
    const prefix = recoveryCookieName + "=";
    const proof = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
    const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(proof ?? "");
    if (!match) return false;
    const expires = Number(match[1]);
    const now = Math.floor(Date.now() / 1000);
    if (expires <= now || expires > now + recoveryProofSeconds) return false;
    return timingSafeEqual(Buffer.from(match[2], "hex"), Buffer.from(recoverySignature(access, refresh, expires), "hex"));
  };

  const handleVerify = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = new URL(request.url, "http://localhost").search.slice(1);
    const isRecovery = new URLSearchParams(query).get("type") === "recovery";
    const failureUrl = isRecovery ? "/reset-password?error=verification_failed" : "/?error=verification_failed";
    if (!dependencies.auth || !dependencies.auth.verifyLink) {
      return reply.redirect(isRecovery ? "/reset-password?error=verify_unavailable" : "/?error=verify_unavailable", 303);
    }
    try {
      const location = await dependencies.auth.verifyLink(query);
      if (location) {
        if (isRecovery) {
          const target = new URL(location);
          const fragment = new URLSearchParams(target.hash.slice(1));
          const access = fragment.get("access_token");
          const refresh = fragment.get("refresh_token");
          if (target.pathname === "/reset-password" &&
              (dependencies.authTrustedOrigins.includes(target.origin) ||
                (dependencies.publicWebOrigin && new URL(dependencies.publicWebOrigin).origin === target.origin)) &&
              fragment.get("type") === "recovery" && !fragment.has("error") && access && refresh) {
            const expires = Math.floor(Date.now() / 1000) + recoveryProofSeconds;
            const proof = expires + "." + recoverySignature(access, refresh, expires);
            reply.header("set-cookie", recoveryCookie(proof, recoveryProofSeconds));
          }
        }
        return reply.redirect(location, 303);
      }
      return reply.redirect(failureUrl, 303);
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Auth verification failed");
      return reply.redirect(failureUrl, 303);
    }
  };

  app.get("/auth/v1/verify", handleVerify);
  app.get("/api/v1/auth/verify", handleVerify);
  app.get("/verify", handleVerify);

  // Same-process replay guard. Another replica fails after the provider rotates the
  // refresh token inside the password update. A simultaneous cross-replica race remains.
  const consumedResetTokens = new Map<string, number>();
  const RESET_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

  const isResetTokenConsumed = (tokenKey: string): boolean => {
    const consumedAt = consumedResetTokens.get(tokenKey);
    if (consumedAt === undefined) return false;
    if (Date.now() - consumedAt > RESET_TOKEN_TTL_MS) {
      consumedResetTokens.delete(tokenKey);
      return false;
    }
    return true;
  };

  const markResetTokenConsumed = (tokenKey: string) => {
    if (consumedResetTokens.size > 1000) {
      const now = Date.now();
      for (const [key, timestamp] of consumedResetTokens) {
        if (now - timestamp > RESET_TOKEN_TTL_MS) {
          consumedResetTokens.delete(key);
        }
      }
    }
    consumedResetTokens.set(tokenKey, Date.now());
  };

  app.post<{ Body: { accessToken?: string; refreshToken?: string; newPassword: string } }>("/api/v1/auth/reset-password", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["newPassword"],
        properties: {
          accessToken: { type: "string", minLength: 10 },
          refreshToken: { type: "string", minLength: 10 },
          newPassword: { type: "string", minLength: 8, maxLength: accountPasswordMaximumLength },
        },
      },
    },
  }, async (request, reply) => {
    if (!dependencies.auth || !dependencies.auth.updateUserPassword) return authUnavailable(reply, request);
    try {
      const accessToken = request.body.accessToken?.trim();
      const refreshToken = request.body.refreshToken?.trim();
      if (!accessToken || !refreshToken) {
        return reply.code(401).send(safeError("UNAUTHENTICATED", "A valid password reset link is required.", request.id));
      }
      if (isResetTokenConsumed(`access:${accessToken}`)) {
        return reply.code(401).send(safeError("INVALID_TOKEN", "The reset link has already been used.", request.id));
      }
      if (!hasRecoveryProof(request.headers.cookie, accessToken, refreshToken)) {
        return reply.code(401).send(safeError("INVALID_TOKEN", "The reset link is invalid or has expired.", request.id));
      }
      const tokens: AuthSessionTokens = { accessToken, refreshToken, expiresIn: 3600 };

      await dependencies.auth.updateUserPassword(tokens, request.body.newPassword);

      markResetTokenConsumed(`access:${accessToken}`);

      setAuthCookies(reply, tokens, dependencies.secureCookies, sessionKey,
        newSessionExpiry(), [recoveryCookie("", 0)]);
      return reply.code(200).send({ status: "password_updated" });
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_SESSION") {
        return reply.code(401).send(safeError("INVALID_TOKEN", "The reset link is invalid or has expired.", request.id));
      }
      if (error instanceof Error && error.message === "PASSWORD_UPDATE_REJECTED") {
        return passwordRejected(reply, request);
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Password update failed");
      return authUnavailable(reply, request);
    }
  });

  app.post<{ Body: { currentPassword: string; newPassword: string } }>("/api/v1/auth/change-password", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["currentPassword", "newPassword"],
        properties: {
          currentPassword: { type: "string", minLength: 1, maxLength: accountPasswordMaximumLength },
          newPassword: { type: "string", minLength: 8, maxLength: accountPasswordMaximumLength },
        },
      },
    },
  }, async (request, reply) => {
    const auth = dependencies.auth;
    if (!auth?.updateUserPassword) return authUnavailable(reply, request);
    const context = await requireAuthenticatedActor(request, reply, auth, dependencies.secureCookies, sessionKey);
    if (!context) return;
    if (!context.sessionExpiresAt) return reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
    try {
      const confirmed = await auth.signIn({ email: context.email, password: request.body.currentPassword });
      if (confirmed.userId !== context.userId) {
        return reply.code(401).send(safeError("INVALID_CURRENT_PASSWORD", "Enter your correct current password.", request.id));
      }
      await auth.updateUserPassword(confirmed.tokens, request.body.newPassword);
      setAuthCookies(reply, confirmed.tokens, dependencies.secureCookies, sessionKey, context.sessionExpiresAt);
      return reply.code(200).send({ status: "password_updated" });
    } catch (error) {
      if (error instanceof Error && ["INVALID_CREDENTIALS", "EMAIL_NOT_CONFIRMED"].includes(error.message)) {
        return reply.code(401).send(safeError("INVALID_CURRENT_PASSWORD", "Enter your correct current password.", request.id));
      }
      if (error instanceof Error && error.message === "PASSWORD_UPDATE_REJECTED") return passwordRejected(reply, request);
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Account password change failed");
      return authUnavailable(reply, request);
    }
  });

  app.post("/api/v1/auth/sign-out", async (request, reply) => {
    if (dependencies.testActor) return reply.code(204).send();
    if (!dependencies.auth) return authUnavailable(reply, request);
    const tokens = readAuthCookies(request.headers.cookie, dependencies.secureCookies);
    try {
      if (tokens) await dependencies.auth.signOut(tokens);
      clearAuthCookies(reply, dependencies.secureCookies, [clearPendingInvitationCookie(dependencies.secureCookies)]);
      return reply.code(204).send();
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Supabase sign-out failed");
      clearAuthCookies(reply, dependencies.secureCookies, [clearPendingInvitationCookie(dependencies.secureCookies)]);
      return authUnavailable(reply, request);
    }
  });

  app.get("/api/v1/me", async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      // Member sessions never carry System Admin capability: the System Console has its own
      // isolated sign-in, so /me does not touch `arden_system` at all.
      const memberships = await dependencies.repository.listMemberships(context.userId);
      const pendingInvitationToken = readPendingInvitationCookie(request.headers.cookie, dependencies.secureCookies);
      return {
        actor: { id: context.userId, email: context.email, fullName: context.fullName, emailVerified: context.emailVerified },
        account: { passwordSetupRequired: Boolean(context.passwordSetupRequired) },
        ...(context.sessionExpiresAt ? { sessionExpiresAt: new Date(context.sessionExpiresAt * 1000).toISOString() } : {}),
        ...(dependencies.testActor ? { testMode: true } : {}),
        ...(pendingInvitationToken ? { pendingInvitationToken } : {}),
        memberships: memberships.map((membership) => ({
          organization: { id: membership.organizationId, name: membership.organizationName },
          status: membership.status.toLowerCase(),
          departmentId: membership.departmentId ?? null,
          departmentName: membership.departmentName ?? null,
          roleCodes: membership.roleCodes,
          roleNames: membership.roleNames ?? [],
          canUsePrivateWorkspace: membership.canUsePrivateWorkspace,
          canReview: membership.canReview ?? false,
        })),
      };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Membership lookup failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post("/api/v1/account/profile", async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    if (!context.emailVerified || !isNormalizedEmail(context.email)) {
      return reply.code(403).send(safeError("VERIFIED_ACCOUNT_REQUIRED", "A verified Auth session is required.", request.id));
    }
    try {
      await dependencies.repository.registerAccountProfile(context.userId, context.email, context.fullName);
      return reply.code(204).send();
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Account profile registration failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Body: { name: string; departmentName?: string } }>("/api/v1/organizations", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["name"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 120 },
          departmentName: { type: "string", minLength: 1, maxLength: 80 },
        },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    // Decision 0041: only Root creates organizations (POST /api/v1/root/organizations). The loopback-only local
    // test actor (decision 0006) keeps this path so manual local testing can still seed an organization.
    if (!dependencies.testActor) {
      return reply.code(403).send(safeError("ROOT_ONLY",
        "Only the installation Root can create organizations. Ask Root to create one or to invite you.", request.id));
    }
    const name = request.body.name.trim();
    const departmentName = request.body.departmentName?.trim();
    if (!isValidLabel(name, 120) || (departmentName && !isValidLabel(departmentName, 80)) || !context.emailVerified || !isNormalizedEmail(context.email)) {
      return reply.code(400).send(safeError("INVALID_ORGANIZATION", "Verified account details and non-empty names are required.", request.id));
    }
    try {
      const organization = await dependencies.repository.createOrganization(
        context.userId, context.email, context.fullName, { name, ...(departmentName ? { departmentName } : {}) }, request.id,
      );
      reply.header("Location", `/api/v1/organizations/${organization.organizationId}`);
      return reply.code(201).send({ organization });
    } catch (error) {
      if (isCheckViolation(error)) {
        return reply.code(409).send(safeError("SYSTEM_ADMIN_ORG_MEMBERSHIP_CONFLICT", "This account cannot join an organization.", request.id));
      }
      if (isUniqueViolation(error)) {
        return reply.code(409).send(safeError("ORGANIZATION_CONFLICT", "An organization with these details could not be created.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Organization creation failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string } }>("/api/v1/organizations/:organizationId/administration", {
    schema: { params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const administration = await dependencies.repository.getOrganizationAdministration(context.userId, request.params.organizationId);
      if (!administration) return reply.code(404).send(resourceNotAvailable(request.id));
      return administration;
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Organization administration lookup failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string }; Body: { name: string } }>("/api/v1/organizations/:organizationId/departments", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 80 } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const name = request.body.name.trim();
    if (!isValidLabel(name, 80)) return reply.code(400).send(safeError("INVALID_REQUEST", "Enter a valid department name.", request.id));
    try {
      const created = await dependencies.repository.createDepartment(context.userId, request.params.organizationId, name, request.id);
      if (!created) return reply.code(404).send(resourceNotAvailable(request.id));
      return reply.code(201).send({ name, status: "active" });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Department creation failed");
      return reply.code(isUniqueViolation(error) ? 409 : 500).send(safeError(isUniqueViolation(error) ? "DEPARTMENT_CONFLICT" : "INTERNAL_ERROR", isUniqueViolation(error) ? "A department with this name could not be created." : "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string; departmentId: string } }>("/api/v1/organizations/:organizationId/departments/:departmentId/delete", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "departmentId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, departmentId: { type: "string", pattern: uuidPattern } },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const result = await dependencies.repository.deleteDepartment(context.userId, request.params.organizationId, request.params.departmentId, request.id);
      if (!result.success) {
        if (result.errorReason === "BASE_DEPARTMENT") {
          return reply.code(409).send(safeError("CANNOT_DELETE_BASE_DEPARTMENT", "The base department of the organization cannot be deleted.", request.id));
        }
        if (result.errorReason === "OWNS_PUBLICATIONS") {
          const count = result.publicationCount;
          return reply.code(409).send({ error: { code: "DEPARTMENT_OWNS_PUBLICATIONS", requestId: request.id,
            message: `This department owns ${count} published ${count === 1 ? "document" : "documents"}. Withdraw them before deleting it.`,
            publicationCount: count } });
        }
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      return reply.code(200).send({ departmentId: request.params.departmentId, status: "archived", unassignedCount: result.unassignedCount ?? 0, reassignedCount: result.reassignedCount ?? 0 });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Department deletion failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string; membershipId: string }; Body: { departmentId: string } }>("/api/v1/organizations/:organizationId/members/:membershipId/department", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "membershipId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, membershipId: { type: "string", pattern: uuidPattern } },
      },
      body: { type: "object", additionalProperties: false, required: ["departmentId"], properties: { departmentId: { type: "string", pattern: uuidPattern } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const changed = await dependencies.repository.changePrimaryDepartment(context.userId, request.params.organizationId, request.params.membershipId, request.body.departmentId, request.id);
      if (!changed) return reply.code(404).send(resourceNotAvailable(request.id));
      return reply.code(200).send({ membershipId: request.params.membershipId, departmentId: request.body.departmentId });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Primary department update failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  // Decision 0050: Root removes any listed member; an IAM admin with Members removes ordinary members only.
  app.post<{ Params: { organizationId: string; membershipId: string }; Body: { reason: string } }>("/api/v1/organizations/:organizationId/members/:membershipId/remove", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "membershipId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, membershipId: { type: "string", pattern: uuidPattern } },
      },
      body: { type: "object", additionalProperties: false, required: ["reason"], properties: { reason: { type: "string", maxLength: 4000 } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const reason = request.body.reason.trim();
    if (!reason || [...reason].length > 1000) {
      return reply.code(400).send(safeError("INVALID_REASON", "Enter a reason of up to 1000 characters.", request.id));
    }
    try {
      const outcome = await dependencies.repository.removeMember(context.userId, request.params.organizationId, request.params.membershipId, reason, request.id);
      if (outcome === "NOT_FOUND") return reply.code(404).send(resourceNotAvailable(request.id));
      if (outcome === "NOT_ALLOWED") {
        return reply.code(409).send(safeError("MEMBER_REMOVAL_NOT_ALLOWED", "You can't remove yourself, and only Root can remove an organization admin.", request.id));
      }
      return reply.code(200).send({ membershipId: request.params.membershipId, status: "removed" });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Member removal failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string }; Body: { departmentId?: string | null; email: string } }>("/api/v1/organizations/:organizationId/invitations", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      body: {
        type: "object", additionalProperties: false, required: ["email"],
        properties: {
          departmentId: { type: "string", pattern: uuidPattern },
          email: { type: "string", minLength: 3, maxLength: 320 },
        },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    if (!context.emailVerified) return reply.code(403).send(safeError("VERIFIED_EMAIL_REQUIRED", "Verify your account email before inviting a member.", request.id));
    if (!dependencies.invitationMailer || !dependencies.publicWebOrigin) {
      return reply.code(503).send(safeError("INVITATIONS_UNAVAILABLE", "Invitation email is not configured.", request.id));
    }
    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashInvitationToken(token);
    const email = request.body.email.trim().toLowerCase();
    if (!isNormalizedEmail(email)) {
      return reply.code(400).send(safeError("INVALID_EMAIL", "Enter a valid email address.", request.id));
    }
    const departmentId = request.body.departmentId ? request.body.departmentId.trim() : null;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    try {
      const invitation = await dependencies.repository.createInvitation(
        context.userId, request.params.organizationId, departmentId, email, tokenHash, expiresAt, request.id,
      );
      if (!invitation) return reply.code(404).send(resourceNotAvailable(request.id));
      try {
        await dependencies.invitationMailer.sendInvitation({
          to: invitation.email, organizationName: invitation.organizationName,
          invitationUrl: `${dependencies.publicWebOrigin}/invite/${token}`, expiresAt: invitation.expiresAt,
        });
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), invitationId: invitation.invitationId, requestId: request.id }, "Invitation email delivery failed");
        return reply.code(502).send({ ...safeError("INVITATION_DELIVERY_FAILED", "The invitation was saved, but mail server acceptance was not confirmed. Check provider status before resending it.", request.id), invitationId: invitation.invitationId });
      }
      return reply.code(202).send({
        invitationId: invitation.invitationId,
        status: "pending",
        deliveryMode: dependencies.invitationDeliveryMode ?? "email",
        expiresAt: invitation.expiresAt.toISOString(),
      });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation creation failed");
      return reply.code(isUniqueViolation(error) ? 409 : 500).send(safeError(isUniqueViolation(error) ? "INVITATION_CONFLICT" : "INTERNAL_ERROR", isUniqueViolation(error) ? "A pending invitation already exists for this email." : "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string; invitationId: string } }>("/api/v1/organizations/:organizationId/invitations/:invitationId/resend", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "invitationId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, invitationId: { type: "string", pattern: uuidPattern } },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    if (!context.emailVerified) return reply.code(403).send(safeError("VERIFIED_EMAIL_REQUIRED", "Verify your account email before resending an invitation.", request.id));
    if (!dependencies.invitationMailer || !dependencies.publicWebOrigin) return reply.code(503).send(safeError("INVITATIONS_UNAVAILABLE", "Invitation email is not configured.", request.id));
    const token = randomBytes(32).toString("base64url");
    let invitation: Awaited<ReturnType<ArdenDataRepository["rotateInvitation"]>>;
    try {
      invitation = await dependencies.repository.rotateInvitation(
        context.userId, request.params.organizationId, request.params.invitationId, hashInvitationToken(token), request.id,
      );
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), invitationId: request.params.invitationId, requestId: request.id }, "Invitation resend lookup failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
    if (!invitation) return reply.code(404).send(resourceNotAvailable(request.id));
    try {
      await dependencies.invitationMailer.sendInvitation({
        to: invitation.email, organizationName: invitation.organizationName,
        invitationUrl: `${dependencies.publicWebOrigin}/invite/${token}`, expiresAt: invitation.expiresAt,
      });
      return reply.code(202).send({
        invitationId: invitation.invitationId,
        status: "pending",
        deliveryMode: dependencies.invitationDeliveryMode ?? "email",
        expiresAt: invitation.expiresAt.toISOString(),
      });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), invitationId: request.params.invitationId, requestId: request.id }, "Invitation resend failed");
      return reply.code(502).send(safeError("INVITATION_DELIVERY_FAILED", "Mail server acceptance was not confirmed. Check provider status before resending the invitation.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string; invitationId: string } }>("/api/v1/organizations/:organizationId/invitations/:invitationId/revoke", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "invitationId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, invitationId: { type: "string", pattern: uuidPattern } },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const revoked = await dependencies.repository.revokeInvitation(
        context.userId, request.params.organizationId, request.params.invitationId, request.id,
      );
      if (!revoked) return reply.code(404).send(resourceNotAvailable(request.id));
      return reply.code(204).send();
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation revoke failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { token: string } }>("/api/v1/invitations/:token", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["token"],
        properties: { token: { type: "string", minLength: 43, maxLength: 43, pattern: "^[A-Za-z0-9_-]+$" } },
      },
    },
  }, async (request, reply) => {
    try {
      const invitation = await dependencies.repository.getInvitationByToken(hashInvitationToken(request.params.token));
      if (!invitation) {
        reply.header("set-cookie", clearPendingInvitationCookie(dependencies.secureCookies));
        return reply.code(404).send(safeError("INVITATION_NOT_AVAILABLE", "This invitation is invalid, has expired, or has already been accepted.", request.id));
      }
      let accountStatus: InvitationAccountStatus | undefined;
      if (dependencies.invitationAccountAdmin) {
        try {
          accountStatus = await dependencies.invitationAccountAdmin.accountStatus(invitation.email);
        } catch (error) {
          // Fail open to the combined sign-in/registration screen rather than guessing.
          request.log.warn({ errorType: safeErrorType(error), requestId: request.id }, "Invitation account lookup failed");
        }
      }
      reply.header("set-cookie", pendingInvitationCookie(request.params.token, dependencies.secureCookies));
      return reply.code(200).send({
        organizationName: invitation.organizationName,
        email: invitation.email,
        expiresAt: invitation.expiresAt.toISOString(),
        ...(accountStatus ? { accountStatus } : {}),
      });
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation lookup failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { token: string }; Body: { fullName: string; password: string } }>("/api/v1/invitations/:token/account", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["token"],
        properties: { token: { type: "string", minLength: 43, maxLength: 43, pattern: "^[A-Za-z0-9_-]+$" } },
      },
      body: {
        type: "object", additionalProperties: false, required: ["fullName", "password"],
        properties: {
          fullName: { type: "string", minLength: 1, maxLength: 200 },
          password: { type: "string", minLength: 8, maxLength: accountPasswordMaximumLength },
        },
      },
    },
  }, async (request, reply) => {
    // Decision 0038: the pending invitation token proves control of the invited mailbox, so the
    // account is created already confirmed for the invitation's own address, with no confirmation email.
    const accountAdmin = dependencies.invitationAccountAdmin;
    if (!dependencies.auth || !accountAdmin) return authUnavailable(reply, request);
    const fullName = request.body.fullName.trim();
    if (!fullName) return reply.code(400).send(safeError("INVALID_FULL_NAME", "Enter your name.", request.id));
    if (!meetsAccountPasswordRequirements(request.body.password)) {
      return reply.code(400).send(safeError("INVALID_PASSWORD", accountPasswordRequirementsMessage, request.id));
    }
    const tokenHash = hashInvitationToken(request.params.token);
    let invitedEmail: string;
    try {
      const invitation = await dependencies.repository.getInvitationByToken(tokenHash);
      if (!invitation) {
        reply.header("set-cookie", clearPendingInvitationCookie(dependencies.secureCookies));
        return reply.code(404).send(safeError("INVITATION_NOT_AVAILABLE", "This invitation is invalid, has expired, or has already been accepted.", request.id));
      }
      invitedEmail = invitation.email.trim().toLowerCase();
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation lookup failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
    const locked = signInThrottle.state(invitedEmail);
    if (locked) {
      reply.header("Retry-After", String(locked.retryAfterSeconds));
      return reply.code(429).send(safeError("TOO_MANY_ATTEMPTS", "Too many attempts. Wait a moment and try again.", request.id));
    }
    try {
      await accountAdmin.createConfirmedAccount({ email: invitedEmail, password: request.body.password, fullName });
    } catch (error) {
      if (error instanceof Error && error.message === "USER_ALREADY_EXISTS") {
        return reply.code(409).send(safeError("ACCOUNT_ALREADY_EXISTS", "An account already exists for this invitation. Sign in to accept it.", request.id));
      }
      if (error instanceof Error && error.message === "SIGNUP_REJECTED") {
        signInThrottle.recordFailure(invitedEmail);
        return reply.code(400).send(safeError("ACCOUNT_SETUP_UNAVAILABLE", "Account setup could not be completed. Try a different password.", request.id));
      }
      if (error instanceof Error && error.message === "ACCOUNT_SETUP_UNCONFIRMED") {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation account creation outcome unknown");
        return reply.code(503).send(safeError("ACCOUNT_SETUP_UNCONFIRMED", "Account setup could not be confirmed. Try again; if the account was created, you will be asked to sign in.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation account creation failed");
      return authUnavailable(reply, request);
    }
    signInThrottle.clear(invitedEmail);
    // No session is issued here: the person signs in next, and that sign-in accepts the invitation.
    reply.header("set-cookie", pendingInvitationCookie(request.params.token, dependencies.secureCookies));
    return reply.code(201).send({ created: true });
  });

  app.post<{ Body: { token: string } }>("/api/v1/invitations/accept", {
    schema: {
      body: { type: "object", additionalProperties: false, required: ["token"], properties: { token: { type: "string", minLength: 43, maxLength: 43, pattern: "^[A-Za-z0-9_-]+$" } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const accepted = await dependencies.repository.acceptInvitation(
        context.userId, context.email, context.fullName, context.emailVerified,
        hashInvitationToken(request.body.token), request.id,
      );
      if (!accepted) return reply.code(404).send(safeError("INVITATION_NOT_AVAILABLE", "This invitation is not available for this account.", request.id));
      reply.header("set-cookie", clearPendingInvitationCookie(dependencies.secureCookies));
      return reply.code(204).send();
    } catch (error) {
      if (isCheckViolation(error)) {
        return reply.code(409).send(safeError("SYSTEM_ADMIN_ORG_MEMBERSHIP_CONFLICT", "This account cannot join an organization.", request.id));
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Invitation acceptance failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string }; Body: CreateSharedDraftBody }>("/api/v1/organizations/:organizationId/knowledge/drafts", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      headers: { type: "object", required: ["idempotency-key"], properties: {
        "idempotency-key": { type: "string", pattern: uuidPattern },
      } },
      body: { type: "object", additionalProperties: false, required: ["sourcePrivateVersionId"], properties: {
        sourcePrivateVersionId: { type: "string", pattern: uuidPattern },
        classification: classificationSchema,
      } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const { organizationId } = request.params;
    let copied: Awaited<ReturnType<PrivateContentStorage["write"]>> | null = null;
    let committed = false;
    let creationAttempted = false;
    try {
      const actor = await dependencies.repository.requireActiveMembership(context.userId, organizationId);
      if (!actor) return reply.code(404).send(resourceNotAvailable(request.id));
      const source = await dependencies.repository.getPrivateContributionSource(
        context.userId, organizationId, request.body.sourcePrivateVersionId,
      );
      if (!source) return reply.code(404).send(resourceNotAvailable(request.id));
      const isPdf = source.mimeType === "application/pdf";
      if ((source.mimeType !== "text/plain" && !isPdf) || !isValidText(source.title, 800, maxTitleCodePoints)) {
        return reply.code(409).send(safeError("SOURCE_NOT_SUPPORTED", "This note version cannot be copied.", request.id));
      }
      // Decision 0034: a private PDF item is contributed as a shared PDF draft holding a copy of the same file.
      let semanticBody = "";
      if (isPdf) {
        copied = await dependencies.storage.writePdf(await dependencies.storage.readPdf(source.sourceUri, source.contentHash));
      } else {
        const body = await dependencies.storage.read(source.sourceUri, source.contentHash);
        if (!isValidText(body, maxBodyBytes, maxBodyBytes)) {
          return reply.code(409).send(safeError("SOURCE_NOT_SUPPORTED", "This note version cannot be copied.", request.id));
        }
        const normalized = normalizeSharedDraftBody(body);
        if (!normalized) {
          return reply.code(409).send(safeError("SOURCE_NOT_SUPPORTED", "This note uses an unsupported Arden document envelope.", request.id));
        }
        semanticBody = normalized;
        copied = await dependencies.storage.write(semanticBody);
      }
      creationAttempted = true;
      const result = await dependencies.repository.createKnowledgeDraft(context.userId, organizationId, {
        actorMembershipId: actor.membershipId,
        sourceVersionId: source.versionId,
        classification: request.body.classification ?? defaultKnowledgeClassification,
        idempotencyKey: request.headers["idempotency-key"] as string,
        expectedSource: source,
        copiedContent: copied,
        suggestedType: isPdf ? null : suggestedKnowledgeType(semanticBody),
        requestId: request.id,
      });
      if (result.kind === "unavailable" || result.kind === "idempotency-conflict") {
        await dependencies.storage.remove(copied.sourceUri);
        copied = null;
        return result.kind === "unavailable"
          ? reply.code(404).send(resourceNotAvailable(request.id))
          : reply.code(409).send(safeError("IDEMPOTENCY_CONFLICT", "Use a new idempotency key for a different request.", request.id));
      }
      if (result.kind === "created") committed = true;
      else {
        await dependencies.storage.remove(copied.sourceUri);
        copied = null;
      }
      reply.header("Cache-Control", "no-store");
      reply.header("ETag", etag(result.draft.currentVersion));
      if (result.draft.mimeType === "application/pdf") {
        const pdfBase64 = (await dependencies.storage.readPdf(result.draft.sourceUri, result.draft.contentHash)).toString("base64");
        return reply.code(result.kind === "created" ? 201 : 200).send({ ...representSharedDraft(result.draft, ""), pdfBase64 });
      }
      const responseBody = result.kind === "created" ? semanticBody
        : await dependencies.storage.read(result.draft.sourceUri, result.draft.contentHash);
      // Same representation as the other draft-creation routes and the draft detail.
      return reply.code(result.kind === "created" ? 201 : 200).send(representSharedDraft(result.draft, responseBody));
    } catch (error) {
      // A failed COMMIT acknowledgement is ambiguous: the database may already
      // reference this copy. Keep it until a reconciler can prove it is orphaned.
      if (copied && !committed && !creationAttempted) {
        try { await dependencies.storage.remove(copied.sourceUri); }
        catch (cleanupError) {
          request.log.error({ errorType: safeErrorType(cleanupError), requestId: request.id }, "Shared draft copy cleanup failed");
        }
      }
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft creation failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string }; Body: { title: string; body: string; classification?: KnowledgeClassification } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/new", {
      schema: {
        params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
        headers: { type: "object", required: ["idempotency-key"], properties: {
          "idempotency-key": { type: "string", pattern: uuidPattern },
        } },
        body: { type: "object", additionalProperties: false, required: ["title", "body"], properties: {
          title: { type: "string", minLength: 1, maxLength: 800 },
          body: { type: "string", maxLength: maxBodyBytes },
          classification: classificationSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const { organizationId } = request.params;
      const title = request.body.title.trim();
      if (!title || !isValidText(title, 800, maxTitleCodePoints)
        || !isValidText(request.body.body, maxBodyBytes, maxBodyBytes)) {
        return reply.code(400).send(safeError("INVALID_REQUEST", "The draft is invalid.", request.id));
      }
      let stored: Awaited<ReturnType<PrivateContentStorage["write"]>> | null = null;
      let creationAttempted = false;
      try {
        const actor = await dependencies.repository.requireActiveMembership(context.userId, organizationId);
        if (!actor) return reply.code(404).send(resourceNotAvailable(request.id));
        const semanticBody = normalizeSharedDraftBody(request.body.body);
        if (!semanticBody) return reply.code(400).send(safeError("INVALID_DOCUMENT", "The Semantic Document is invalid.", request.id));
        stored = await dependencies.storage.write(semanticBody);
        creationAttempted = true;
        const result = await dependencies.repository.createNewKnowledgeDraft(context.userId, organizationId, {
          actorMembershipId: actor.membershipId, title, classification: request.body.classification ?? defaultKnowledgeClassification,
          idempotencyKey: request.headers["idempotency-key"] as string, content: stored, requestId: request.id,
        });
        if (result.kind === "unavailable" || result.kind === "idempotency-conflict") {
          await dependencies.storage.remove(stored.sourceUri);
          return result.kind === "unavailable"
            ? reply.code(404).send(resourceNotAvailable(request.id))
            : reply.code(409).send(safeError("IDEMPOTENCY_CONFLICT", "Use a new idempotency key for a different request.", request.id));
        }
        if (result.kind === "replayed") await dependencies.storage.remove(stored.sourceUri);
        const body = result.kind === "created" ? semanticBody
          : await dependencies.storage.read(result.draft.sourceUri, result.draft.contentHash);
        reply.header("Cache-Control", "no-store");
        reply.header("ETag", etag(result.draft.currentVersion));
        return reply.code(result.kind === "created" ? 201 : 200).send(representSharedDraft(result.draft, body));
      } catch (error) {
        if (stored && !creationAttempted) {
          try { await dependencies.storage.remove(stored.sourceUri); }
          catch (cleanupError) {
            request.log.error({ errorType: safeErrorType(cleanupError), requestId: request.id }, "Shared draft cleanup failed");
          }
        }
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft creation failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string }; Body: { title: string; pdfBase64?: string; uploadedPdfId?: string; classification?: KnowledgeClassification } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/pdf", {
      bodyLimit: maxPdfBase64Length + 4096,
      schema: {
        params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
        headers: { type: "object", required: ["idempotency-key"], properties: {
          "idempotency-key": { type: "string", pattern: uuidPattern },
        } },
        body: { type: "object", additionalProperties: false, required: ["title"], properties: {
          uploadedPdfId: { type: "string", pattern: uuidPattern },
          title: { type: "string", minLength: 1, maxLength: 800 },
          pdfBase64: { type: "string", minLength: 8, maxLength: maxPdfBase64Length },
          classification: classificationSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const title = request.body.title.trim();
      const { pdfBase64: encoded, uploadedPdfId } = request.body;
      if (!title || !isValidText(title, 800, maxTitleCodePoints) || Boolean(encoded) === Boolean(uploadedPdfId)) {
        return reply.code(400).send(safeError("INVALID_PDF", "Choose one PDF source.", request.id));
      }
      const uploadedBytes = encoded ? decodePdfBase64(encoded) : null;
      if (encoded && !uploadedBytes) return reply.code(400).send(safeError("INVALID_PDF", "Choose a valid PDF file up to 5 MB.", request.id));
      let stored: Awaited<ReturnType<PrivateContentStorage["writePdf"]>> | null = null;
      let creationAttempted = false;
      try {
        const actor = await dependencies.repository.requireActiveMembership(context.userId, request.params.organizationId);
        if (!actor) return reply.code(404).send(resourceNotAvailable(request.id));
        const bytes = uploadedPdfId
          ? await dependencies.repository.uploadedPdfs?.read(context.userId, request.params.organizationId, uploadedPdfId,
            (_file, uri, hash) => dependencies.storage.readPdf(uri, hash))
          : uploadedBytes;
        if (!bytes) return reply.code(404).send(resourceNotAvailable(request.id));
        // The working version owns a separate object from the original upload.
        stored = await dependencies.storage.writePdf(bytes);
        creationAttempted = true;
        const result = await dependencies.repository.createNewKnowledgeDraft(context.userId, request.params.organizationId, {
          actorMembershipId: actor.membershipId, title, classification: request.body.classification ?? defaultKnowledgeClassification,
          idempotencyKey: request.headers["idempotency-key"] as string, content: stored, requestId: request.id,
        });
        if (result.kind === "unavailable" || result.kind === "idempotency-conflict") {
          await dependencies.storage.remove(stored.sourceUri);
          return result.kind === "unavailable" ? reply.code(404).send(resourceNotAvailable(request.id))
            : reply.code(409).send(safeError("IDEMPOTENCY_CONFLICT", "Use a new idempotency key for a different request.", request.id));
        }
        if (result.kind === "replayed") await dependencies.storage.remove(stored.sourceUri);
        const pdfBase64 = result.kind === "created" ? bytes.toString("base64")
          : (await dependencies.storage.readPdf(result.draft.sourceUri, result.draft.contentHash)).toString("base64");
        reply.header("Cache-Control", "no-store");
        reply.header("ETag", etag(result.draft.currentVersion));
        return reply.code(result.kind === "created" ? 201 : 200).send({ ...representSharedDraft(result.draft, ""), pdfBase64 });
      } catch (error) {
        if (stored && !creationAttempted) {
          try { await dependencies.storage.remove(stored.sourceUri); }
          catch (cleanupError) { request.log.error({ errorType: safeErrorType(cleanupError), requestId: request.id }, "PDF cleanup failed"); }
        }
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "PDF draft creation failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string } }>("/api/v1/organizations/:organizationId/knowledge/options", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const options = await dependencies.repository.getKnowledgeOptions(context.userId, request.params.organizationId);
      if (!options) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      return options;
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge options failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string }; Querystring: DraftsPublishingQuery }>("/api/v1/organizations/:organizationId/knowledge/drafts", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } }, querystring: draftsPublishingQuerySchema },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const cursor = request.query.cursor ? decodeCursor(request.query.cursor, true) : null;
      if (request.query.cursor && !cursor) return reply.code(400).send(safeError("INVALID_REQUEST", "The cursor is invalid.", request.id));
      const limit = Number(request.query.limit ?? 100);
      const scope = request.query.scope ?? "MY";
      const drafts = await dependencies.repository.listKnowledgeDrafts(context.userId, request.params.organizationId, { limit, cursor }, scope);
      if (!drafts) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      return representPublishingPage(drafts, limit, representSharedDraftSummary);
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft list failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string; draftId: string } }>("/api/v1/organizations/:organizationId/knowledge/drafts/:draftId", {
    schema: { params: { type: "object", required: ["organizationId", "draftId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
    } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const load = () => dependencies.repository.getKnowledgeDraft(context.userId, request.params.organizationId, request.params.draftId);
      const draft = await load();
      if (!draft) return reply.code(404).send(resourceNotAvailable(request.id));
      const content = await readKnowledgeContent(dependencies.storage, draft.sourceUri, draft.contentHash, draft.mimeType)
        .catch(ignoreMissingContent);
      const stillAuthorized = await load();
      if (!stillAuthorized) return reply.code(404).send(resourceNotAvailable(request.id));
      if (stillAuthorized.currentVersion !== draft.currentVersion) {
        return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Open it again.", request.id));
      }
      if (!content) throw new Error("Shared draft content missing at its current revision");
      reply.header("Cache-Control", "no-store");
      reply.header("ETag", etag(draft.currentVersion));
      return { ...representSharedDraft(draft, content.body), ...(content.pdfBase64 ? { pdfBase64: content.pdfBase64 } : {}) };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft read failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string; draftId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/versions", {
      schema: { params: { type: "object", required: ["organizationId", "draftId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const versions = await dependencies.repository.listKnowledgeDraftVersions(context.userId,
          request.params.organizationId, request.params.draftId);
        if (!versions) return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return { items: versions.map(({ id, version, mimeType, createdAt }) => ({
          id, version, mimeType, createdAt: createdAt.toISOString(),
        })) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft version list failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string; draftId: string; versionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/versions/:versionId", {
      schema: { params: { type: "object", required: ["organizationId", "draftId", "versionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
        versionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, draftId, versionId } = request.params;
        const version = await dependencies.repository.getKnowledgeDraftVersion(context.userId,
          organizationId, draftId, versionId);
        if (!version) return reply.code(404).send(resourceNotAvailable(request.id));
        const content = await readKnowledgeContent(dependencies.storage, version.sourceUri,
          version.contentHash, version.mimeType).catch(ignoreMissingContent);
        const stillAuthorized = await dependencies.repository.getKnowledgeDraftVersion(context.userId,
          organizationId, draftId, versionId);
        if (!stillAuthorized || stillAuthorized.contentHash !== version.contentHash
          || stillAuthorized.sourceUri !== version.sourceUri) {
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        if (!content) throw new Error("Shared draft version content missing");
        reply.header("Cache-Control", "no-store");
        return { id: version.id, version: version.version, mimeType: version.mimeType,
          createdAt: version.createdAt.toISOString(), body: content.body,
          ...(content.pdfBase64 ? { pdfBase64: content.pdfBase64 } : {}) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft version read failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; draftId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/delete", {
      schema: {
        params: { type: "object", required: ["organizationId", "draftId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", properties: { "if-match": { type: "string", maxLength: 64 } } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const expectedVersion = parseEtag(request.headers["if-match"]);
      if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the draft before deleting.", request.id));
      if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
      try {
        const result = await dependencies.repository.deleteKnowledgeDraft(context.userId,
          request.params.organizationId, request.params.draftId, expectedVersion, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "conflict") return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Refresh My Documents before deleting it.", request.id));
        if (result.kind === "not-deletable") return reply.code(409).send(safeError("DRAFT_NOT_DELETABLE", "Only unfinished drafts can be deleted. Withdraw a pending request first; approved documents use the publication workflow.", request.id));
        reply.header("Cache-Control", "no-store");
        return { deleted: true };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft deletion failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0044: reset an unfinished update draft on a published document back to current_publication.
  app.post<{ Params: { organizationId: string; draftId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/discard-update", {
      schema: {
        params: { type: "object", required: ["organizationId", "draftId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", properties: { "if-match": { type: "string", maxLength: 64 } } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const expectedVersion = parseEtag(request.headers["if-match"]);
      if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the draft before discarding.", request.id));
      if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
      if (!dependencies.repository.discardUpdateDraft) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      try {
        const result = await dependencies.repository.discardUpdateDraft(context.userId,
          request.params.organizationId, request.params.draftId, expectedVersion, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "conflict") return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Reload before discarding.", request.id));
        if (result.kind === "locked") return reply.code(409).send(safeError("DRAFT_LOCKED", "Another teammate is actively editing this update draft.", request.id));
        if (result.kind === "pending-review") return reply.code(409).send(safeError("PENDING_REVIEW", "Withdraw the pending submission before discarding the update draft.", request.id));
        if (result.kind === "not-published") return reply.code(409).send(safeError("DRAFT_NOT_PUBLISHED", "Unpublished drafts use delete instead of discard update.", request.id));
        if (result.replacedSourceUri) await eraseReplaced([result.replacedSourceUri], request);
        reply.header("Cache-Control", "no-store");
        reply.header("ETag", etag(result.currentVersion));
        return { discarded: true, currentVersion: result.currentVersion };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Update draft discard failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0044: explicit audited Owner Department transfer for published documents (IAM_DOCUMENT_GOVERNANCE or Root).
  app.post<{ Params: { organizationId: string; documentId: string }; Body: { targetDepartmentId: string; reason: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/transfer-department", {
      schema: {
        params: { type: "object", required: ["organizationId", "documentId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern },
        } },
        body: { type: "object", additionalProperties: false, required: ["targetDepartmentId", "reason"], properties: {
          targetDepartmentId: { type: "string", pattern: uuidPattern },
          reason: { type: "string", minLength: 1, maxLength: 1000 },
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      if (!dependencies.repository.transferDocumentOwnerDepartment) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      try {
        const result = await dependencies.repository.transferDocumentOwnerDepartment(context.userId,
          request.params.organizationId, request.params.documentId,
          request.body.targetDepartmentId, request.body.reason, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "invalid-reason") return reply.code(400).send(safeError("INVALID_REQUEST", "Give a reason of 1 to 1000 characters.", request.id));
        if (result.kind === "invalid-department") return reply.code(400).send(safeError("INVALID_DEPARTMENT", "Choose an active department in this organization.", request.id));
        if (result.kind === "not-published") return reply.code(409).send(safeError("NOT_PUBLISHED", "Only published documents can transfer Owner Department.", request.id));
        if (result.kind === "pending-review") return reply.code(409).send(safeError("PENDING_REVIEW", "Resolve or withdraw pending review submissions before transferring Owner Department.", request.id));
        if (result.kind === "preparing") return reply.code(409).send(safeError("PUBLICATION_PREPARING", "Wait for the current publication activation to complete before transferring Owner Department.", request.id));
        reply.header("Cache-Control", "no-store");
        return {
          transferred: result.kind === "transferred",
          previousDepartmentId: result.previousDepartmentId,
          targetDepartmentId: result.targetDepartmentId,
        };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Owner department transfer failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.patch<{ Params: { organizationId: string; draftId: string }; Body: SharedDraftPatch & { pdfBase64?: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId", {
      bodyLimit: maxPdfBase64Length + maxBodyBytes,
      schema: {
        params: { type: "object", required: ["organizationId", "draftId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", properties: { "if-match": { type: "string", maxLength: 64 } } },
        body: { type: "object", additionalProperties: false, minProperties: 1, properties: {
          title: { type: "string", minLength: 1, maxLength: 800 },
          body: { type: "string", maxLength: maxBodyBytes },
          pdfBase64: { type: "string", minLength: 8, maxLength: maxPdfBase64Length },
          classification: classificationSchema,
          responsibleDepartmentId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
          targetScopeType: { enum: ["ORGANIZATION", "DEPARTMENT", null] },
          // Shape only; counts, duplicates and membership/department state are TargetReaderPolicy field errors.
          targetReaders: targetReadersSchema,
          management: managementSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const expectedVersion = parseEtag(request.headers["if-match"]);
      if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the draft before saving.", request.id));
      if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
      const { pdfBase64, ...patch } = request.body;
      if ((patch.title !== undefined && (!patch.title.trim() || !isValidText(patch.title, 800, maxTitleCodePoints)))
        || (patch.body !== undefined && !isValidText(patch.body, maxBodyBytes, maxBodyBytes))) {
        return reply.code(400).send(safeError("INVALID_REQUEST", "The draft is invalid.", request.id));
      }
      const { organizationId, draftId } = request.params;
      let stored: Awaited<ReturnType<PrivateContentStorage["write"]>> | null = null;
      let updateAttempted = false;
      try {
        const existing = await dependencies.repository.getKnowledgeDraft(context.userId, organizationId, draftId);
        if (!existing) return reply.code(404).send(resourceNotAvailable(request.id));
        if (existing.currentVersion !== expectedVersion) {
          return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Reload it before saving again.", request.id));
        }
        if (existing.mimeType === "application/pdf" && patch.body !== undefined) {
          return reply.code(400).send(safeError("INVALID_REQUEST", "Uploaded PDFs cannot be edited as text.", request.id));
        }
        if (pdfBase64 !== undefined && (existing.mimeType !== "application/pdf" || patch.body !== undefined)) {
          return reply.code(400).send(safeError("INVALID_REQUEST", "Replace a PDF with another PDF.", request.id));
        }
        let replacement: Buffer | null = null;
        if (pdfBase64 !== undefined) {
          const bytes = decodePdfBase64(pdfBase64);
          if (!bytes) return reply.code(400).send(safeError("INVALID_PDF", "Choose a valid PDF file up to 5 MB.", request.id));
          replacement = bytes;
        }
        const semanticBody = patch.body === undefined ? undefined : normalizeSharedDraftBody(patch.body);
        if (semanticBody === null) {
          return reply.code(400).send(safeError("INVALID_DOCUMENT", "The Semantic Document is invalid.", request.id));
        }
        // Capture the response bytes before committing: another save may immediately replace the open version.
        const content = replacement ? { body: "", pdfBase64: replacement.toString("base64") }
          : typeof semanticBody === "string" ? { body: semanticBody, pdfBase64: undefined }
          : await readKnowledgeContent(dependencies.storage, existing.sourceUri, existing.contentHash, existing.mimeType)
            .catch(ignoreMissingContent);
        if (!content) {
          const fresh = await dependencies.repository.getKnowledgeDraft(context.userId, organizationId, draftId);
          if (!fresh) return reply.code(404).send(resourceNotAvailable(request.id));
          if (fresh.currentVersion !== expectedVersion) {
            return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Reload it before saving again.", request.id));
          }
          throw new Error("Shared draft content missing at its current revision");
        }
        if (replacement) stored = await dependencies.storage.writePdf(replacement);
        else if (typeof semanticBody === "string") stored = await dependencies.storage.write(semanticBody);
        updateAttempted = true;
        const result = await dependencies.repository.updateKnowledgeDraft(context.userId, organizationId, draftId,
          expectedVersion, { ...patch, title: patch.title?.trim() },
          stored, request.id);
        if (result.kind !== "updated") {
          if (stored) await dependencies.storage.remove(stored.sourceUri);
          if (result.kind === "conflict") return reply.code(412).send(safeError("VERSION_CONFLICT", "This draft changed. Reload it before saving again.", request.id));
          if (result.kind === "locked") {
            const editorLabel = result.activeEditorDisplayName ?? "—";
            return reply.code(409).send({
              error: {
                code: "DRAFT_LOCKED",
                message: `Currently being edited by ${editorLabel}.`,
                activeEditorDisplayName: result.activeEditorDisplayName,
                activeEditorUpdatedAt: result.activeEditorUpdatedAt,
                activeEditorStale: result.activeEditorStale,
                requestId: request.id,
              },
            });
          }
          if (result.kind === "invalid-metadata") return reply.code(400).send(safeError("INVALID_METADATA", "The draft metadata is invalid.", request.id));
          if (result.kind === "invalid-target-readers") {
            return reply.code(400).send({ error: { code: "INVALID_TARGET_READERS", message: result.reason,
              requestId: request.id, field: result.field } });
          }
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        await eraseReplaced(result.replacedSourceUris, request);
        reply.header("Cache-Control", "no-store");
        reply.header("ETag", etag(result.draft.currentVersion));
        return { ...representSharedDraft(result.draft, content.body), ...(content.pdfBase64 ? { pdfBase64: content.pdfBase64 } : {}) };
      } catch (error) {
        if (stored && !updateAttempted) {
          try { await dependencies.storage.remove(stored.sourceUri); }
          catch (cleanupError) {
            request.log.error({ errorType: safeErrorType(cleanupError), requestId: request.id }, "Shared draft update cleanup failed");
          }
        }
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Shared draft update failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; draftId: string; correctionRequestId?: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/submit/:correctionRequestId?", {
      schema: {
        params: { type: "object", required: ["organizationId", "draftId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern },
          correctionRequestId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", required: ["idempotency-key"], properties: {
          "idempotency-key": { type: "string", pattern: uuidPattern },
          "if-match": { type: "string", maxLength: 64 },
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const expectedVersion = parseEtag(request.headers["if-match"]);
      if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the draft before submitting.", request.id));
      if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
      try {
        const currentDraft = await dependencies.repository.getKnowledgeDraft(context.userId,
          request.params.organizationId, request.params.draftId);
        if (currentDraft && currentDraft.currentVersion === expectedVersion) {
          const content = await readKnowledgeContent(dependencies.storage, currentDraft.sourceUri, currentDraft.contentHash, currentDraft.mimeType)
            .catch(ignoreMissingContent);
          if (!content) {
            const fresh = await dependencies.repository.getKnowledgeDraft(context.userId, request.params.organizationId, request.params.draftId);
            if (!fresh) return reply.code(404).send(resourceNotAvailable(request.id));
            if (fresh.currentVersion !== expectedVersion) {
              return reply.code(409).send(safeError("SUBMISSION_CONFLICT", "Reload this draft and its review status.", request.id));
            }
            throw new Error("Shared draft content missing before submission");
          }
          if (currentDraft.mimeType === "text/plain") {
            const parsed = parseSemanticDocument(content.body);
            if (parsed.ok ? !semanticDocumentHasText(parsed.document) : !content.body.trim()) {
              return reply.code(409).send(safeError("DRAFT_NOT_READY", "Add document content before submitting.", request.id));
            }
          }
        }
        const result = await dependencies.repository.submitKnowledgeDraft(context.userId,
          request.params.organizationId, request.params.draftId, expectedVersion,
          request.headers["idempotency-key"] as string, request.id, request.params.correctionRequestId?.toLowerCase());
        if (result.kind === "correction-conflict") return reply.code(409).send(safeError(
          "CORRECTION_CONFLICT", "This correction request changed. Reopen the draft to check its status.", request.id));
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "conflict") return reply.code(409).send(safeError("SUBMISSION_CONFLICT", "Reload this draft and its review status.", request.id));
        if (result.kind === "locked") {
          const editorLabel = result.activeEditorDisplayName ?? "—";
          return reply.code(409).send({
            error: {
              code: "DRAFT_LOCKED",
              message: `Currently being edited by ${editorLabel}.`,
              activeEditorDisplayName: result.activeEditorDisplayName,
              activeEditorUpdatedAt: result.activeEditorUpdatedAt,
              activeEditorStale: result.activeEditorStale,
              requestId: request.id,
            },
          });
        }
        if (result.kind === "not-ready") return reply.code(409).send(safeError("DRAFT_NOT_READY", "Complete document details and readers, then save before submitting.", request.id));
        reply.header("Cache-Control", "no-store");
        return reply.code(result.kind === "submitted" ? 201 : 200).send(representSubmission(result.submission));
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge submission failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // T5.1 (FR-DOC-06): the author withdraws their own pending submission; it leaves the review queue.
  app.post<{ Params: { organizationId: string; submissionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/submissions/:submissionId/withdraw", {
      schema: { params: { type: "object", required: ["organizationId", "submissionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, submissionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = await dependencies.repository.withdrawKnowledgeSubmission(context.userId,
          request.params.organizationId, request.params.submissionId, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "conflict") return reply.code(409).send(safeError("SUBMISSION_NOT_PENDING",
          "Only a submission that is still waiting for review can be withdrawn.", request.id));
        reply.header("Cache-Control", "no-store");
        return representSubmission(result.submission);
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge submission withdrawal failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0023: the Organization Admin governance catalog. Metadata only; `readable` marks documents the
  // Admin already reads, which open in the Library instead of an inspection.
  app.get<{ Params: { organizationId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/governance/publications", {
      schema: { params: { type: "object", required: ["organizationId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId } = request.params;
        const items = await dependencies.repository.listGovernancePublications(context.userId, organizationId);
        if (!items) return reply.code(404).send(resourceNotAvailable(request.id));
        const readable = new Set((await dependencies.repository.listPublishedKnowledge(context.userId, organizationId) ?? [])
          .map((item) => item.draftId));
        reply.header("Cache-Control", "no-store");
        return { items: items.map((item) => ({ ...item, publishedAt: item.publishedAt.toISOString(),
          readable: readable.has(item.documentId) })) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Governance catalog failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; documentId: string }; Body: { reason: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/governance/publications/:documentId/inspections", {
      schema: {
        params: { type: "object", required: ["organizationId", "documentId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern } } },
        body: { type: "object", additionalProperties: false, required: ["reason"],
          properties: { reason: { type: "string", maxLength: 4000 } } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, documentId } = request.params;
        const readable = (await dependencies.repository.listPublishedKnowledge(context.userId, organizationId) ?? [])
          .some((item) => item.draftId === documentId);
        if (readable) return reply.code(409).send(safeError("ALREADY_A_READER",
          "You can already read this document in the Library.", request.id));
        const result = await dependencies.repository.openGovernanceInspection(context.userId, organizationId, documentId,
          request.body.reason);
        if (result.kind === "invalid-reason") return reply.code(400).send(safeError("INVALID_REASON",
          "Give a reason of 1 to 1000 characters.", request.id));
        if (result.kind !== "opened") return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return reply.code(201).send({ inspectionId: result.inspectionId });
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Governance inspection open failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string; inspectionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/governance/inspections/:inspectionId", {
      schema: { params: { type: "object", required: ["organizationId", "inspectionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, inspectionId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, inspectionId } = request.params;
        const ended = () => reply.code(404).send(safeError("INSPECTION_ENDED",
          "This inspection has ended. Open the document again with a reason.", request.id));
        const view = await dependencies.repository.useGovernanceInspection(context.userId, organizationId, inspectionId);
        if (!view) return ended();
        const content = await readKnowledgeContent(dependencies.storage, view.sourceUri, view.contentHash, view.mimeType);
        const still = await dependencies.repository.useGovernanceInspection(context.userId, organizationId, inspectionId);
        if (!still || still.contentHash !== view.contentHash) return ended();
        reply.header("Cache-Control", "no-store");
        return { ...representGovernanceView(view, content), inspectionId,
          readers: { mode: view.readerMode, departmentId: view.readerDepartmentId, names: view.readerNames },
          reason: view.reason, expiresAt: still.expiresAt.toISOString() };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Governance inspection read failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0023: the responsible reviewer's read-only view of a current publication (not a reader source).
  app.get<{ Params: { organizationId: string; documentId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/responsible-view", {
      schema: { params: { type: "object", required: ["organizationId", "documentId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, documentId } = request.params;
        const view = await dependencies.repository.getResponsiblePublicationView(context.userId, organizationId, documentId);
        if (!view) return reply.code(404).send(resourceNotAvailable(request.id));
        const content = await readKnowledgeContent(dependencies.storage, view.sourceUri, view.contentHash, view.mimeType);
        const still = await dependencies.repository.getResponsiblePublicationView(context.userId, organizationId, documentId);
        if (!still || still.contentHash !== view.contentHash) return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return representGovernanceView(view, content);
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Responsible publication view failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0024: direct withdrawal only by a current Organization Admin, with a reason.
  app.post<{ Params: { organizationId: string; documentId: string }; Body: { reason: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/withdrawal", {
      schema: {
        params: { type: "object", required: ["organizationId", "documentId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern } } },
        body: { type: "object", additionalProperties: false, required: ["reason"],
          properties: { reason: { type: "string", maxLength: 4000 } } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = await dependencies.repository.withdrawPublicationDirectly(context.userId,
          request.params.organizationId, request.params.documentId, request.body.reason);
        if (result.kind === "invalid-reason") return reply.code(400).send(safeError("INVALID_REASON",
          "Give a reason of 1 to 1000 characters.", request.id));
        if (result.kind === "preparing") return reply.code(409).send(safeError("NEWER_VERSION_PREPARING",
          "A newer version is being prepared. Withdraw it after it finishes.", request.id));
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return { status: "WITHDRAWN" };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Direct withdrawal failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0023: a reader reports a problem with the current publication they can read.
  app.post<{ Params: { organizationId: string; publishedVersionId: string }; Body: { message: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/published/:publishedVersionId/reports", {
      schema: {
        params: { type: "object", required: ["organizationId", "publishedVersionId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, publishedVersionId: { type: "string", pattern: uuidPattern } } },
        body: { type: "object", additionalProperties: false, required: ["message"],
          properties: { message: { type: "string", maxLength: 4000 } } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, publishedVersionId } = request.params;
        const message = request.body.message.trim();
        if (!message || [...message].length > 1000) return reply.code(400).send(safeError("INVALID_MESSAGE",
          "Describe the problem in 1 to 1000 characters.", request.id));
        const actor = await dependencies.repository.getTargetReaderActor(context.userId, organizationId);
        const publication = actor ? await dependencies.repository.getPublishedKnowledge(context.userId, organizationId, publishedVersionId) : null;
        if (!actor || !publication || publication.expired || publication.earlier
          || !canRead(actor, { organizationId, readers: publication.targetReaders })) {
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        const result = await dependencies.repository.reportPublicationProblem(context.userId, organizationId,
          publication.draftId, publishedVersionId, message);
        if (result.kind === "duplicate") return reply.code(409).send(safeError("ALREADY_REPORTED",
          "You already reported this document. The responsible reviewers can see it.", request.id));
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return reply.code(201).send({ id: result.reportId });
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication report failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string }; Querystring: { disposition?: "closed"; cursor?: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/reports", {
      schema: { params: { type: "object", required: ["organizationId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern } } },
        querystring: { type: "object", additionalProperties: false, properties: {
          disposition: { type: "string", enum: ["closed"] },
          cursor: { type: "string", pattern: uuidPattern },
        }, dependencies: { cursor: ["disposition"] } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = request.query.disposition === "closed"
          ? await dependencies.repository.listClosedPublicationReports(context.userId, request.params.organizationId,
            request.query.cursor ?? null)
          : { items: await dependencies.repository.listPublicationReports(context.userId, request.params.organizationId) };
        if (!result?.items) return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return { ...result, items: result.items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication report list failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; reportId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/reports/:reportId/dismiss", {
      schema: { params: { type: "object", required: ["organizationId", "reportId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, reportId: { type: "string", pattern: uuidPattern } } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const closed = await dependencies.repository.dismissPublicationReport(context.userId,
          request.params.organizationId, request.params.reportId);
        if (!closed) return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return { status: "CLOSED" };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication report dismiss failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // T6.3 retry (decision 0011, FAILED -> PREPARING): the author prepares their approved snapshot again after a
  // temporary failure. Idempotent by state, so it takes no Idempotency-Key; a repeat returns the same result.
  app.post<{ Params: { organizationId: string; submissionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/submissions/:submissionId/publication-retry", {
      schema: { params: { type: "object", required: ["organizationId", "submissionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, submissionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = await dependencies.repository.retryKnowledgePublication(context.userId,
          request.params.organizationId, request.params.submissionId);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "not-failed") return reply.code(409).send(safeError("PUBLICATION_NOT_FAILED",
          "Only a publication that failed to prepare can be tried again.", request.id));
        if (result.kind === "not-retryable") return reply.code(409).send(safeError("PUBLICATION_NOT_RETRYABLE",
          "This failure cannot be fixed by trying again.", request.id));
        if (result.kind === "superseded") return reply.code(409).send(safeError("PUBLICATION_SUPERSEDED",
          "A newer version of this document is already published.", request.id));
        if (result.kind === "correction-ended") return reply.code(409).send(safeError("CORRECTION_ENDED",
          "The maintenance correction ended. Open the draft to check for a new request.", request.id));
        reply.header("Cache-Control", "no-store");
        return representSubmission(result.submission);
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge publication retry failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // T6.1 (SDD S-16): the author asks to change the readers of a published document or to withdraw it.
  app.post<{ Params: { organizationId: string; documentId: string };
    Body: { type: "READER_CHANGE" | "WITHDRAWAL"; reason: string; targetReaders?: TargetReadersInput } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/change-requests", {
      schema: {
        params: { type: "object", required: ["organizationId", "documentId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", required: ["idempotency-key"], properties: {
          "idempotency-key": { type: "string", pattern: uuidPattern },
        } },
        body: { type: "object", additionalProperties: false, required: ["type", "reason"], properties: {
          type: { type: "string", enum: ["READER_CHANGE", "WITHDRAWAL"] },
          reason: { type: "string", minLength: 1, maxLength: 4000 },
          targetReaders: targetReadersSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = await dependencies.repository.requestPublicationChange(context.userId,
          request.params.organizationId, request.params.documentId, {
            type: request.body.type, reason: request.body.reason, targetReaders: request.body.targetReaders,
            idempotencyKey: request.headers["idempotency-key"] as string,
          }, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "not-published") return reply.code(409).send(safeError("DOCUMENT_NOT_PUBLISHED",
          "Only a published document can have its readers changed or be withdrawn.", request.id));
        if (result.kind === "conflict") return reply.code(409).send(safeError("SUBMISSION_CONFLICT",
          "This document already has a request waiting for review.", request.id));
        if (result.kind === "invalid-request") return reply.code(400).send(safeError("INVALID_REQUEST", result.reason, request.id));
        if (result.kind === "invalid-target-readers") {
          return reply.code(400).send({ error: { code: "INVALID_TARGET_READERS", message: result.reason,
            requestId: request.id, field: result.field } });
        }
        reply.header("Cache-Control", "no-store");
        return reply.code(result.kind === "requested" ? 201 : 200).send(representSubmission(result.submission));
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge change request failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0032 B: a reviewed renewal of the current publication's Valid until (no content, reader or owner change).
  app.post<{ Params: { organizationId: string; documentId: string }; Body: { expirationDate: string | null; reason: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/renewal", {
      schema: {
        params: { type: "object", required: ["organizationId", "documentId"], properties: {
          organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern },
        } },
        headers: { type: "object", required: ["idempotency-key"], properties: {
          "idempotency-key": { type: "string", pattern: uuidPattern },
        } },
        body: { type: "object", additionalProperties: false, required: ["expirationDate", "reason"], properties: {
          expirationDate: { type: ["string", "null"], maxLength: 10 },
          reason: { type: "string", minLength: 1, maxLength: 4000 },
        } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const result = await dependencies.repository.requestPublicationRenewal(context.userId,
          request.params.organizationId, request.params.documentId, { expirationDate: request.body.expirationDate,
            reason: request.body.reason, idempotencyKey: request.headers["idempotency-key"] as string }, request.id);
        if (result.kind === "not-found") return reply.code(404).send(resourceNotAvailable(request.id));
        if (result.kind === "invalid-reason") return reply.code(400).send(safeError("INVALID_REASON",
          "Give a reason of 1 to 1000 characters.", request.id));
        if (result.kind === "invalid-date") return reply.code(400).send(safeError("INVALID_EXPIRATION_DATE",
          "Choose an expiration date after today, or leave it empty.", request.id));
        if (result.kind === "not-renewable") return reply.code(409).send(safeError("NOT_RENEWABLE",
          "This document has no expiry to renew.", request.id));
        if (result.kind === "not-yet") return reply.code(409).send(safeError("RENEWAL_NOT_YET_AVAILABLE",
          "You can renew on the author's behalf from 7 days before the document expires.", request.id));
        if (result.kind === "pending") return reply.code(409).send(safeError("RENEWAL_PENDING",
          "A renewal is already waiting for review.", request.id));
        reply.header("Cache-Control", "no-store");
        return reply.code(result.kind === "requested" ? 201 : 200).send(representSubmission(result.submission));
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication renewal request failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  // Decision 0032 A4: validity of the current publications the caller is responsible for (metadata only).
  app.get<{ Params: { organizationId: string }; Querystring: { documentId?: string } }>("/api/v1/organizations/:organizationId/knowledge/renewals", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern },
      } },
      querystring: { type: "object", additionalProperties: false, properties: {
        documentId: { type: "string", pattern: uuidPattern },
      } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const items = await dependencies.repository.listPublicationRenewalState(
        context.userId,
        request.params.organizationId,
        request.query.documentId,
      );
      if (!items) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      return { items };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication renewal state failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string }; Querystring: PublishingQuery }>("/api/v1/organizations/:organizationId/knowledge/submissions", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } }, querystring: publishingQuerySchema },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const cursor = request.query.cursor ? decodeCursor(request.query.cursor, true) : null;
      if (request.query.cursor && !cursor) return reply.code(400).send(safeError("INVALID_REQUEST", "The cursor is invalid.", request.id));
      const limit = Number(request.query.limit ?? 100);
      const submissions = await dependencies.repository.listKnowledgeSubmissions(context.userId, request.params.organizationId, { limit, cursor });
      if (!submissions) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      return representPublishingPage(submissions, limit, representSubmission);
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Knowledge submission list failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string } }>("/api/v1/organizations/:organizationId/knowledge/reviewer-grants", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const grants = await dependencies.repository.listReviewerGrants(context.userId, request.params.organizationId);
      if (!grants) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      return { items: grants.map((grant) => ({ ...grant, validFrom: grant.validFrom.toISOString(),
        validUntil: grant.validUntil?.toISOString() ?? null })) };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Reviewer grant list failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.post<{ Params: { organizationId: string }; Body: {
    reviewerMembershipId: string; scope?: ReviewerGrantInput["scope"]; departmentId?: string | null;
    classifications?: ReviewerGrantInput["classifications"]; level?: ReviewerGrantInput["level"];
    validUntil?: string | null;
  } }>(
    "/api/v1/organizations/:organizationId/knowledge/reviewer-grants", {
      schema: {
        params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
        body: { type: "object", additionalProperties: false,
          required: ["reviewerMembershipId"], properties: {
            reviewerMembershipId: { type: "string", pattern: uuidPattern },
            scope: { type: "string", enum: ["DEPARTMENT", "ORGANIZATION"], default: "DEPARTMENT" },
            departmentId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
            classifications: { type: "array", minItems: 1, maxItems: 3, uniqueItems: true,
              items: classificationSchema },
            level: { type: "string", enum: ["STANDARD", "SPECIALIST", "SENIOR"] },
            validUntil: { anyOf: [{ type: "string", maxLength: 40 }, { type: "null" }] },
          } },
      },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      const { validUntil, ...rest } = request.body;
      const scope = rest.scope ?? "DEPARTMENT";
      const departmentId = rest.departmentId ?? null;
      const expiry = validUntil ? new Date(validUntil) : null;
      if ((expiry && (!Number.isFinite(expiry.getTime()) || expiry <= new Date()))
        || (scope === "DEPARTMENT" && departmentId === null)
        || (scope === "ORGANIZATION" && departmentId !== null)) {
        return reply.code(400).send(safeError("INVALID_REQUEST", "The reviewer grant is invalid.", request.id));
      }
      try {
        const grant = await dependencies.repository.createReviewerGrant(context.userId, request.params.organizationId, {
          reviewerMembershipId: rest.reviewerMembershipId, scope, departmentId,
          level: rest.level,
          // Decision 0013: a grant no longer narrows by classification; legacy pending submissions still match a level.
          classifications: rest.classifications ?? [...allKnowledgeClassifications],
          validUntil: expiry,
        }, request.id);
        if (!grant) return reply.code(404).send(resourceNotAvailable(request.id));
        reply.header("Cache-Control", "no-store");
        return reply.code(201).send({ ...grant, validFrom: grant.validFrom.toISOString(),
          validUntil: grant.validUntil?.toISOString() ?? null });
      } catch (error) {
        if (error instanceof ReviewerGrantConflictError) {
          return reply.code(409).send(safeError("REVIEWER_GRANT_EXISTS",
            "Review permission already assigned for this scope.", request.id));
        }
        if (error instanceof ReviewerGrantSelfError) {
          return reply.code(403).send(safeError("REVIEWER_GRANT_SELF",
            "Ask another administrator to grant you review permission.", request.id));
        }
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Reviewer grant creation failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; grantId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/reviewer-grants/:grantId/deactivate", {
      schema: { params: { type: "object", required: ["organizationId", "grantId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, grantId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const deactivated = await dependencies.repository.deactivateReviewerGrant(context.userId,
          request.params.organizationId, request.params.grantId, request.id);
        return deactivated ? reply.code(204).send() : reply.code(404).send(resourceNotAvailable(request.id));
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Reviewer grant deactivation failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string } }>("/api/v1/organizations/:organizationId/knowledge/reviews", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const assigned = await dependencies.repository.listAssignedReviews(context.userId, request.params.organizationId);
      const decided = assigned ? await dependencies.repository.listDecidedReviews(context.userId, request.params.organizationId) : null;
      if (!assigned || !decided) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      // REV-02: the pending queue plus the caller's own decided submissions.
      return { items: assigned.map((item) => ({ ...item, submittedAt: item.submittedAt.toISOString() })),
        decided: decided.map((item) => ({ ...item, submittedAt: item.submittedAt.toISOString(),
          decidedAt: item.decidedAt.toISOString() })) };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Review queue failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string; submissionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/reviews/:submissionId", {
      schema: { params: { type: "object", required: ["organizationId", "submissionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, submissionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, submissionId } = request.params;
        const detail = await dependencies.repository.getAssignedReview(context.userId, organizationId, submissionId);
        if (!detail) return reply.code(404).send(resourceNotAvailable(request.id));
        const content = await readKnowledgeContent(dependencies.storage, detail.sourceUri, detail.submission.contentHash, detail.mimeType);
        const stillAuthorized = await dependencies.repository.getAssignedReview(context.userId, organizationId, submissionId);
        if (!stillAuthorized || stillAuthorized.submission.snapshotVersionId !== detail.submission.snapshotVersionId
          || stillAuthorized.submission.contentHash !== detail.submission.contentHash) {
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        reply.header("Cache-Control", "no-store");
        return { ...representSubmission(detail.submission), ...content, mimeType: detail.mimeType,
          reviewAiAvailable: detail.submission.requestType === "CONTENT" && Boolean(dependencies.askArden?.reviewSubmission)
            && reviewerAiOrganizations.has(organizationId),
          submittedByMembershipId: detail.submittedByMembershipId,
          proposedReaders: detail.proposedReaders };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Review detail failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string; submissionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/reviews/:submissionId/changes", {
      schema: { params: { type: "object", required: ["organizationId", "submissionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, submissionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, submissionId } = request.params;
        const detail = await dependencies.repository.getAssignedReview(context.userId, organizationId, submissionId);
        if (!detail) return reply.code(404).send(resourceNotAvailable(request.id));
        if (detail.submission.requestType !== "CONTENT" || !detail.basePublishedVersionRecorded) return { status: "NOT_RECORDED" };
        if (!detail.basePublishedVersionId) return { status: "FIRST_PUBLICATION" };
        const base = await dependencies.repository.getReviewBaseVersion(context.userId, organizationId, submissionId);
        if (!base || base.publishedVersionId !== detail.basePublishedVersionId) return reply.code(404).send(resourceNotAvailable(request.id));
        const [before, after] = await Promise.all([
          readKnowledgeContent(dependencies.storage, base.sourceUri, base.contentHash, base.mimeType),
          readKnowledgeContent(dependencies.storage, detail.sourceUri, detail.submission.contentHash, detail.mimeType),
        ]);
        const comparable = async (content: { body: string; pdfBase64?: string }, mime: string): Promise<ComparableText> => {
          if (mime === "application/pdf") return extractPdfComparisonText(Buffer.from(content.pdfBase64 ?? "", "base64"));
          const text = visibleVersionText(content.body, mime);
          return text !== null ? { text } : { reason: content.body.length > 200_000 ? "TOO_LARGE" : "NO_TEXT" };
        };
        const [left, right] = await Promise.all([comparable(before, base.mimeType), comparable(after, detail.mimeType)]);
        const rows = "text" in left && "text" in right ? compareLines(left.text, right.text) : null;
        // Storage and PDF parsing can outlive a grant or pending review. Recheck both exact sources before release.
        const latest = await dependencies.repository.getAssignedReview(context.userId, organizationId, submissionId);
        const latestBase = await dependencies.repository.getReviewBaseVersion(context.userId, organizationId, submissionId);
        if (!latest || !latestBase || latest.submission.snapshotVersionId !== detail.submission.snapshotVersionId
          || latest.submission.contentHash !== detail.submission.contentHash || latest.basePublishedVersionId !== base.publishedVersionId
          || latestBase.publishedVersionId !== base.publishedVersionId || latestBase.contentHash !== base.contentHash) {
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        const baseMetadata = { publishedVersionId: base.publishedVersionId, label: base.label, publishedAt: base.publishedAt.toISOString() };
        const originals = { base: { ...baseMetadata, mimeType: base.mimeType, ...before },
          proposed: { snapshotVersionId: detail.submission.snapshotVersionId, mimeType: detail.mimeType, ...after } };
        if (rows === null) return { status: "UNAVAILABLE", reason:
          ("reason" in left && left.reason === "TOO_LARGE") || ("reason" in right && right.reason === "TOO_LARGE")
            || ("text" in left && "text" in right) ? "TOO_LARGE" : "NO_TEXT", ...originals };
        return { status: "AVAILABLE", rows,
          ...(base.mimeType === "application/pdf" || detail.mimeType === "application/pdf" ? originals : { base: baseMetadata }) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Review changes failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string; submissionId: string }; Body: {
    action: "APPROVE" | "REJECT";
    expectedSnapshotVersionId: string; expectedContentHash: string; comment?: string | null;
    approvedReaders?: TargetReadersInput;
  } }>("/api/v1/organizations/:organizationId/knowledge/reviews/:submissionId/decisions", {
    schema: {
      params: { type: "object", required: ["organizationId", "submissionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, submissionId: { type: "string", pattern: uuidPattern },
      } },
      headers: { type: "object", required: ["idempotency-key"], properties: {
        "idempotency-key": { type: "string", pattern: uuidPattern },
      } },
      body: { type: "object", additionalProperties: false,
        required: ["action", "expectedSnapshotVersionId", "expectedContentHash"], properties: {
          action: { type: "string", enum: ["APPROVE", "REJECT"] },
          expectedSnapshotVersionId: { type: "string", pattern: uuidPattern },
          expectedContentHash: { type: "string", pattern: "^[0-9a-f]{64}$" },
          comment: { anyOf: [{ type: "string", maxLength: 2000 }, { type: "null" }] },
          // Shape only; validity and narrowing are decided after authorization (T2.1).
          approvedReaders: targetReadersSchema,
        } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      if (request.body.action === "APPROVE") {
        const pendingReview = await dependencies.repository.getAssignedReview(context.userId,
          request.params.organizationId, request.params.submissionId);
        if (pendingReview
          && pendingReview.submission.snapshotVersionId === request.body.expectedSnapshotVersionId
          && pendingReview.submission.contentHash === request.body.expectedContentHash) {
          await readKnowledgeContent(dependencies.storage, pendingReview.sourceUri, pendingReview.submission.contentHash, pendingReview.mimeType);
        }
      }
      const result = await dependencies.repository.decideReview(context.userId, request.params.organizationId,
        request.params.submissionId, request.body.action, request.body.expectedSnapshotVersionId,
        request.body.expectedContentHash, request.body.comment ?? null,
        request.headers["idempotency-key"] as string, request.id, request.body.approvedReaders);
      if (result.kind === "not-found" || (result.kind === "denied" && result.reason === "NOT_AUTHORIZED")) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      if (result.kind === "conflict") return reply.code(409).send(safeError("REVIEW_CONFLICT", "This submission changed. Reload it before deciding.", request.id));
      if (result.kind === "denied") {
        if (result.reason === "INVALID_READERS") {
          return reply.code(400).send({ error: { code: "INVALID_READERS",
            message: result.message ?? "The approved readers are invalid.", requestId: request.id, field: result.field } });
        }
        if (result.reason === "INVALID_REQUEST") {
          return reply.code(400).send(safeError("INVALID_REQUEST", "Approved readers apply only to an approval.", request.id));
        }
        if (result.reason === "READERS_NOT_SUPPORTED") {
          return reply.code(400).send(safeError("READERS_NOT_SUPPORTED",
            "This request has no proposed reader policy to adjust.", request.id));
        }
        if (result.reason === "AUTHOR_DECISION_WINDOW") {
          return reply.code(409).send(safeError("AUTHOR_DECISION_WINDOW",
            "The author decides this renewal first. Reviewers can decide it after 3 days or once the document expires.", request.id));
        }
        if (result.reason === "PUBLICATION_CHANGED") {
          return reply.code(409).send(safeError("PUBLICATION_CHANGED",
            "This document changed since the request was made, or a newer version is still being prepared.", request.id));
        }
        if (result.reason === "READERS_WIDENED") {
          return reply.code(409).send(safeError("READERS_WIDENED",
            "Approved readers can keep or narrow the proposed readers, never widen them.", request.id));
        }
        return reply.code(result.reason === "COMMENT_REQUIRED" ? 400 : 409)
          .send(safeError(result.reason, "This review decision cannot be applied.", request.id));
      }
      reply.header("Cache-Control", "no-store");
      return reply.code(result.kind === "decided" ? 201 : 200).send(representSubmission(result.submission));
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Review decision failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string }; Querystring: { scope?: PublicationScope } }>("/api/v1/organizations/:organizationId/knowledge/published", {
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuidPattern },
    } }, querystring: { type: "object", additionalProperties: false, properties: {
      scope: { type: "string", enum: [...publicationScopes] },
    } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const { organizationId } = request.params;
      const actor = await dependencies.repository.getTargetReaderActor(context.userId, organizationId);
      const items = actor ? await dependencies.repository.listPublishedKnowledge(context.userId, organizationId) : null;
      if (!actor || !items) return reply.code(404).send(resourceNotAvailable(request.id));
      reply.header("Cache-Control", "no-store");
      // T1.3: the API applies TargetReaderPolicy itself; publication RLS is defence in depth.
      const scope = request.query.scope ?? "ALL_READABLE";
      const readable = items.filter((item) => canRead(actor, { organizationId, readers: item.targetReaders })
        && matchesPublicationScope(item.targetReaders?.mode, scope)
        && (scope !== "SHARED" || !item.authoredByActor));
      return { items: readable.map(({ sourceUri: _sourceUri, authoredByActor: _authoredByActor, targetReaders, ...item }) => ({ ...item,
        ...(item.management?.summary ? { summary: item.management.summary } : {}),
        targetReaders: representReaderMode(targetReaders),
        publishedAt: item.publishedAt.toISOString(), validFrom: item.validFrom.toISOString(),
        validUntil: item.validUntil?.toISOString() ?? null })) };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Published knowledge list failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });


  app.get<{ Params: { organizationId: string; documentId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/documents/:documentId/versions", {
      schema: { params: { type: "object", required: ["organizationId", "documentId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, documentId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, documentId } = request.params;
        const items = await dependencies.repository.listReadableDocumentVersions(context.userId, organizationId, documentId);
        if (!items) return reply.code(404).send(resourceNotAvailable(request.id));
        return { items: items.map(item => ({ ...item, publishedAt: item.publishedAt.toISOString() })) };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Publication versions failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.get<{ Params: { organizationId: string; publishedVersionId: string } }>(
    "/api/v1/organizations/:organizationId/knowledge/published/:publishedVersionId", {
      schema: { params: { type: "object", required: ["organizationId", "publishedVersionId"], properties: {
        organizationId: { type: "string", pattern: uuidPattern }, publishedVersionId: { type: "string", pattern: uuidPattern },
      } } },
    }, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const context = await requestActor(request, reply);
      if (!context) return;
      try {
        const { organizationId, publishedVersionId } = request.params;
        // T1.3: unreadable and missing publications return the same 404 RESOURCE_NOT_AVAILABLE.
        let readByRoot = false;
        const readablePublication = async () => {
          const actor = await dependencies.repository.getTargetReaderActor(context.userId, organizationId);
          if (!actor) return null;
          readByRoot = actor.isRoot === true;
          const found = await dependencies.repository.getPublishedKnowledge(context.userId, organizationId, publishedVersionId);
          if (!found || !canRead(actor, { organizationId, readers: found.targetReaders })) return null;
          if (found.earlier) {
            if (!found.currentPublishedVersionId) return null;
            const current = await dependencies.repository.getPublishedKnowledge(context.userId, organizationId, found.currentPublishedVersionId);
            if (!current || current.earlier || !canRead(actor, { organizationId, readers: current.targetReaders })) return null;
          }
          return found;
        };
        // Decision 0032 A3: an old link to an expired publication explains instead of showing the content.
        const expiredPublication = (publication: PublishedKnowledge) => {
          reply.header("Cache-Control", "no-store");
          const expiredOn = publication.management?.expirationDate ?? null;
          const owner = publication.responsibleDepartmentName;
          const shown = expiredOn ? new Date(`${expiredOn}T00:00:00Z`).toLocaleDateString("en-US",
            { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;
          return reply.code(410).send({ error: { code: "DOCUMENT_EXPIRED", requestId: request.id,
            message: `This document expired${shown ? ` on ${shown}` : ""}. Contact ${owner ?? "the owner department"}.`,
            expiredOn, ownerDepartmentName: owner, title: publication.title } });
        };
        const publication = await readablePublication();
        if (!publication) return reply.code(404).send(resourceNotAvailable(request.id));
        if (publication.expired) return expiredPublication(publication);
        const mimeType = publication.sourceUri.endsWith(".pdf") ? "application/pdf" : "text/plain";
        const content = await readKnowledgeContent(dependencies.storage, publication.sourceUri, publication.contentHash, mimeType);
        const canEditRelationships = !publication.earlier && (await graphRelationshipService?.canManageLinks(
          context.userId, organizationId, publication.draftId,
        ) ?? false);
        const stillAuthorized = await readablePublication();
        if (!stillAuthorized || stillAuthorized.contentHash !== publication.contentHash
          || stillAuthorized.earlier !== publication.earlier
          || stillAuthorized.currentPublishedVersionId !== publication.currentPublishedVersionId) {
          return reply.code(404).send(resourceNotAvailable(request.id));
        }
        if (stillAuthorized.expired) return expiredPublication(stillAuthorized);
        // Decision 0041 B4: the author learns that Root opened the content; without the record, nothing is shown.
        if (readByRoot) await dependencies.repository.recordRootDocumentView(context.userId, organizationId, publication.id);
        reply.header("Cache-Control", "no-store");
        return { id: publication.id, draftId: publication.draftId, title: publication.title,
          isAuthor: stillAuthorized.authoredByActor ?? false,
          authorName: stillAuthorized.authorName ?? null,
          originalAuthorId: stillAuthorized.originalAuthorId ?? null,
          originalAuthorDisplayName: stillAuthorized.originalAuthorDisplayName ?? null,
          contributors: stillAuthorized.contributors ?? [],
          canUpdate: stillAuthorized.canUpdate ?? false,
          ...(stillAuthorized.activeEditor ? { activeEditor: stillAuthorized.activeEditor } : {}),
          earlier: publication.earlier ?? false, currentPublishedVersionId: publication.currentPublishedVersionId ?? publication.id,
          management: publication.management,
          ...(publication.management?.summary ? { summary: publication.management.summary } : {}),
          canEditRelationships,
          classification: publication.classification,
          responsibleDepartmentId: publication.responsibleDepartmentId,
          responsibleDepartmentName: publication.responsibleDepartmentName,
          ...content, mimeType, contentHash: publication.contentHash,
          targetReaders: representReaderMode(publication.targetReaders),
          publishedAt: publication.publishedAt.toISOString(), validFrom: publication.validFrom.toISOString(),
          validUntil: publication.validUntil?.toISOString() ?? null };
      } catch (error) {
        request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Published knowledge read failed");
        return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
      }
    });

  app.post<{ Params: { organizationId: string }; Body: DraftWrite }>("/api/v1/organizations/:organizationId/private-workspace/drafts", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      body: draftBodySchema,
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const organizationId = request.params.organizationId;
    const write = normalizeWrite(request.body);
    if (!write) return reply.code(400).send(safeError("INVALID_REQUEST", "The note is invalid.", request.id));
    try {
      if (!await dependencies.repository.canCreateDraft(context.userId, organizationId)) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      const stored = await dependencies.storage.write(write.body);
      const draft = await dependencies.repository.createDraft(context.userId, organizationId, write, stored, request.id);
      if (!draft) {
        await dependencies.storage.remove(stored.sourceUri);
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      const response = await representDraft(draft, dependencies.storage);
      reply.header("Location", `/api/v1/organizations/${organizationId}/private-workspace/drafts/${draft.id}`);
      reply.header("ETag", etag(draft.currentVersion));
      return reply.code(201).send(response);
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private draft creation failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string }; Querystring: { limit?: string; cursor?: string } }>("/api/v1/organizations/:organizationId/private-workspace/drafts", {
    schema: {
      params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          limit: { type: "string", pattern: "^(?:[1-9][0-9]?|100)$", maxLength: 3 },
          cursor: { type: "string", maxLength: 1024 },
        },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const limit = request.query.limit ? Number(request.query.limit) : defaultListLimit;
    const cursor = request.query.cursor ? decodeCursor(request.query.cursor) : null;
    if (request.query.cursor && !cursor) return reply.code(400).send(safeError("INVALID_REQUEST", "The cursor is invalid.", request.id));
    try {
      const result = await dependencies.repository.listDrafts(context.userId, request.params.organizationId, limit, cursor);
      if (!result) return reply.code(404).send(resourceNotAvailable(request.id));
      return {
        items: result.items.map(representNoteSummary),
        nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
      };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private draft list failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string; draftId: string } }>("/api/v1/organizations/:organizationId/private-workspace/drafts/:draftId", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "draftId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern } },
      },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const draft = await dependencies.repository.getDraft(context.userId, request.params.organizationId, request.params.draftId);
      if (!draft) return reply.code(404).send(resourceNotAvailable(request.id));
      const representation = await representDraft(draft, dependencies.storage);
      reply.header("ETag", etag(draft.currentVersion));
      return representation;
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private draft read failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.patch<{ Params: { organizationId: string; draftId: string }; Body: DraftPatch }>("/api/v1/organizations/:organizationId/private-workspace/drafts/:draftId", {
    schema: {
      params: {
        type: "object", required: ["organizationId", "draftId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern } },
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          title: { type: "string", maxLength: 800 },
          body: { type: "string", maxLength: maxBodyBytes },
        },
      },
      headers: { type: "object", properties: { "if-match": { type: "string", maxLength: 64 } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const expectedVersion = parseEtag(request.headers["if-match"]);
    if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the note before saving.", request.id));
    if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
    const patch = normalizePatch(request.body);
    if (!patch) return reply.code(400).send(safeError("INVALID_REQUEST", "The note is invalid.", request.id));
    const { organizationId, draftId } = request.params;
    let stored: Awaited<ReturnType<PrivateContentStorage["write"]>> | null = null;
    try {
      if (!await dependencies.repository.canUpdateDraft(context.userId, organizationId, draftId)) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      if (patch.body !== undefined) stored = await dependencies.storage.write(patch.body);
      const result = await dependencies.repository.updateDraft(context.userId, organizationId, draftId, expectedVersion, patch, stored, request.id);
      if (result.kind === "not-found") {
        if (stored) await dependencies.storage.remove(stored.sourceUri);
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      if (result.kind === "conflict") {
        if (stored) await dependencies.storage.remove(stored.sourceUri);
        return reply.code(412).send(safeError("VERSION_CONFLICT", "This note changed. Reload it before saving again.", request.id));
      }
      if (result.kind === "wrong-kind") {
        if (stored) await dependencies.storage.remove(stored.sourceUri);
        return reply.code(409).send(safeError("PDF_ITEM_NOT_EDITABLE", "A PDF can't be edited as text. Rename it or replace the file.", request.id));
      }
      privateLive.saved(context.userId, organizationId, draftId);
      await eraseReplaced(result.replacedSourceUris, request);
      const representation = await representDraft(result.draft, dependencies.storage);
      reply.header("ETag", etag(result.draft.currentVersion));
      return representation;
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private draft update failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  /** Decision 0031: content objects an overwrite made unreachable; failures are logged, not reported to the caller. */
  async function eraseReplaced(sourceUris: string[], request: FastifyRequest) {
    for (const sourceUri of sourceUris) {
      try { await dependencies.storage.remove(sourceUri); }
      catch (error) { request.log.warn({ errorType: safeErrorType(error), requestId: request.id }, "Replaced private content could not be erased"); }
    }
  }

  // Decision 0034 (spec F03-FILE): an original PDF kept in Private next to notes.
  const pdfItemBody = {
    type: "object", additionalProperties: false, required: ["pdfBase64"],
    properties: {
      title: { type: "string", maxLength: 800 },
      pdfBase64: { type: "string", minLength: 8, maxLength: maxPdfBase64Length },
      // Text the browser extracted for the owner's private AI; empty for a PDF without a text layer.
      text: { type: "string", maxLength: maxBodyBytes },
      collectionId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
    },
  } as const;
  type PdfItemBody = { title?: string; pdfBase64: string; text?: string; collectionId?: string | null };
  /** Validates the upload and stores the file and its text; returns null for an invalid request. */
  const storePdfItem = async (body: PdfItemBody): Promise<StoredContentFields | "invalid"> => {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body.pdfBase64)) return "invalid";
    const bytes = decodePdfBase64(body.pdfBase64);
    const text = body.text?.trim() ? body.text : null;
    if (!bytes || (text !== null && !isValidText(text, maxBodyBytes, maxBodyBytes))) return "invalid";
    const file = await dependencies.storage.writePdf(bytes);
    if (text === null) return file;
    try {
      const stored = await dependencies.storage.write(text);
      return { ...file, text: { sourceUri: stored.sourceUri, contentHash: stored.contentHash } };
    } catch (error) {
      await dependencies.storage.remove(file.sourceUri);
      throw error;
    }
  };
  const removeStored = async (stored: StoredContentFields) => {
    await dependencies.storage.remove(stored.sourceUri);
    if (stored.text) await dependencies.storage.remove(stored.text.sourceUri);
  };
  const draftParams = {
    type: "object", required: ["organizationId", "draftId"],
    properties: { organizationId: { type: "string", pattern: uuidPattern }, draftId: { type: "string", pattern: uuidPattern } },
  } as const;

  app.post<{ Params: { organizationId: string }; Body: PdfItemBody }>("/api/v1/organizations/:organizationId/private-workspace/drafts/pdf", {
    bodyLimit: pdfItemBodyLimit,
    schema: { params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
      body: { ...pdfItemBody, required: ["title", "pdfBase64"] } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const { organizationId } = request.params;
    const title = request.body.title ?? "";
    if (!isValidText(title, 800, maxTitleCodePoints)) return reply.code(400).send(safeError("INVALID_PDF", "Choose a valid PDF file up to 5 MB.", request.id));
    let stored: StoredContentFields | null = null;
    try {
      if (!await dependencies.repository.canCreateDraft(context.userId, organizationId)) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      const result = await storePdfItem(request.body);
      if (result === "invalid") return reply.code(400).send(safeError("INVALID_PDF", "Choose a valid PDF file up to 5 MB.", request.id));
      stored = result;
      const draft = await dependencies.repository.createDraft(context.userId, organizationId,
        { title: title.trim() || "Untitled PDF", body: "", collectionId: request.body.collectionId ?? null }, stored, request.id);
      if (!draft) {
        await removeStored(stored);
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      reply.header("Location", `/api/v1/organizations/${organizationId}/private-workspace/drafts/${draft.id}`);
      reply.header("ETag", etag(draft.currentVersion));
      return reply.code(201).send(representPrivateNote(draft, ""));
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private PDF creation failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.get<{ Params: { organizationId: string; draftId: string } }>("/api/v1/organizations/:organizationId/private-workspace/drafts/:draftId/pdf", {
    schema: { params: draftParams },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    try {
      const draft = await dependencies.repository.getDraft(context.userId, request.params.organizationId, request.params.draftId);
      if (!draft || draft.mimeType !== "application/pdf") return reply.code(404).send(resourceNotAvailable(request.id));
      const bytes = await dependencies.storage.readPdf(draft.sourceUri, draft.contentHash);
      reply.header("Cache-Control", "no-store");
      reply.header("ETag", etag(draft.currentVersion));
      return { id: draft.id, version: draft.currentVersion, contentHash: draft.contentHash, pdfBase64: bytes.toString("base64") };
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private PDF read failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  app.put<{ Params: { organizationId: string; draftId: string }; Body: PdfItemBody }>("/api/v1/organizations/:organizationId/private-workspace/drafts/:draftId/pdf", {
    bodyLimit: pdfItemBodyLimit,
    schema: { params: draftParams, body: pdfItemBody,
      headers: { type: "object", properties: { "if-match": { type: "string", maxLength: 64 } } } },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const expectedVersion = parseEtag(request.headers["if-match"]);
    if (expectedVersion === "missing") return reply.code(428).send(safeError("PRECONDITION_REQUIRED", "Reload the file before replacing it.", request.id));
    if (expectedVersion === null) return reply.code(400).send(safeError("INVALID_REQUEST", "The version precondition is invalid.", request.id));
    const { organizationId, draftId } = request.params;
    let stored: StoredContentFields | null = null;
    try {
      if (!await dependencies.repository.canUpdateDraft(context.userId, organizationId, draftId)) {
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      const result = await storePdfItem(request.body);
      if (result === "invalid") return reply.code(400).send(safeError("INVALID_PDF", "Choose a valid PDF file up to 5 MB.", request.id));
      stored = result;
      const title = request.body.title?.trim();
      const update = await dependencies.repository.updateDraft(context.userId, organizationId, draftId, expectedVersion,
        title ? { title } : {}, stored, request.id);
      if (update.kind !== "updated") {
        await removeStored(stored);
        if (update.kind === "conflict") return reply.code(412).send(safeError("VERSION_CONFLICT", "This file changed. Reload it before replacing it.", request.id));
        if (update.kind === "wrong-kind") return reply.code(409).send(safeError("NOT_A_PDF_ITEM", "Only a PDF item can take a PDF file.", request.id));
        return reply.code(404).send(resourceNotAvailable(request.id));
      }
      privateLive.saved(context.userId, organizationId, draftId);
      await eraseReplaced(update.replacedSourceUris, request);
      reply.header("ETag", etag(update.draft.currentVersion));
      return representPrivateNote(update.draft, "");
    } catch (error) {
      request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Private PDF replacement failed");
      return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
    }
  });

  return app;
}

async function requireAuthenticatedActor(request: FastifyRequest, reply: FastifyReply, auth: AuthProvider | null,
  secureCookies: boolean, sessionKey: Buffer, testActor?: SessionContext): Promise<SessionContext | null> {
  if (testActor) return testActor;
  if (!auth) {
    authUnavailable(reply, request);
    return null;
  }
  const session = readBoundSession(request.headers.cookie, secureCookies, sessionKey);
  if (!session) {
    clearAuthCookies(reply, secureCookies);
    reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
    return null;
  }
  try {
    const resolution = await auth.resolveSession(session.tokens);
    if (resolution.kind === "authenticated") {
      if (Date.now() >= session.expiresAt * 1000) {
        clearAuthCookies(reply, secureCookies);
        reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
        return null;
      }
      if (resolution.rotatedSession) setAuthCookies(reply, resolution.rotatedSession, secureCookies,
        sessionKey, session.expiresAt);
      return {
        userId: resolution.userId,
        email: resolution.email,
        fullName: resolution.fullName,
        emailVerified: resolution.emailVerified,
        passwordSetupRequired: resolution.passwordSetupRequired,
        sessionExpiresAt: session.expiresAt,
      };
    }
    if (resolution.kind === "unavailable") {
      authUnavailable(reply, request);
      return null;
    }
    clearAuthCookies(reply, secureCookies);
    reply.code(401).send(safeError("UNAUTHENTICATED", "Sign in to continue.", request.id));
    return null;
  } catch (error) {
    request.log.error({ errorType: safeErrorType(error), requestId: request.id }, "Session validation failed");
    authUnavailable(reply, request);
    return null;
  }
}

function passwordRejected(reply: FastifyReply, request: FastifyRequest) {
  return reply.code(400).send(safeError("PASSWORD_REJECTED",
    "Password does not meet requirements. Use at least 8 characters with a mix of letters and numbers.", request.id));
}

function cookieNames(secure: boolean): { access: string; refresh: string; session: string } {
  return secure
    ? { access: "__Host-arden_access", refresh: "__Host-arden_refresh", session: "__Host-arden_session" }
    : { access: "arden_access", refresh: "arden_refresh", session: "arden_session" };
}

function readBoundSession(header: string | undefined, secure: boolean, key: Buffer):
  { tokens: AuthSessionTokens; expiresAt: number } | null {
  const tokens = readAuthCookies(header, secure);
  if (!tokens || !header) return null;
  const name = cookieNames(secure).session;
  const value = header.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  const expiresAt = readSessionExpiry(value, tokens, key);
  return expiresAt === null ? null : { tokens, expiresAt };
}

function readAuthCookies(header: string | undefined, secure: boolean): AuthSessionTokens | null {
  if (!header || header.length > 8192) return null;
  const names = cookieNames(secure);
  const parsed = new Map<string, string>();
  for (const segment of header.split(";")) {
    const separator = segment.indexOf("=");
    if (separator <= 0) continue;
    const name = segment.slice(0, separator).trim();
    if (name === names.access || name === names.refresh) parsed.set(name, segment.slice(separator + 1).trim());
  }
  const accessToken = parsed.get(names.access);
  const refreshToken = parsed.get(names.refresh);
  if (!accessToken || !refreshToken || accessToken.length > 4096 || refreshToken.length > 2048) return null;
  return { accessToken, refreshToken, expiresIn: 3600 };
}

function setAuthCookies(reply: FastifyReply, tokens: AuthSessionTokens, secure: boolean, key: Buffer,
  expiresAt = newSessionExpiry(), additional: string[] = []): void {
  const names = cookieNames(secure);
  const maxAge = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
  const attributes = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=${maxAge}`;
  reply.header("set-cookie", [
    `${names.access}=${tokens.accessToken}; ${attributes}`,
    `${names.refresh}=${tokens.refreshToken}; ${attributes}`,
    `${names.session}=${sealSession(tokens, expiresAt, key)}; ${attributes}`,
    ...additional,
  ]);
}

function oauthStateName(secure: boolean): string { return secure ? "__Host-arden_oauth" : "arden_oauth"; }
function oauthStateCookie(value: string, secure: boolean): string {
  return `${oauthStateName(secure)}=${value}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=600`;
}
function clearOAuthStateCookie(secure: boolean): string {
  return `${oauthStateName(secure)}=; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=0`;
}
function readOAuthState(header: string | undefined, secure: boolean): { flowId: string; verifier: string; client: "web" | "desktop" } | null {
  if (!header || header.length > 8192) return null;
  const prefix = `${oauthStateName(secure)}=`;
  const value = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
  if (!value || value.length > 3000) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || !("flowId" in parsed) || !("verifier" in parsed) || !("client" in parsed)) return null;
    const state = parsed as Record<string, unknown>;
    if (typeof state.flowId !== "string" || !/^[a-f0-9]{32}$/i.test(state.flowId) ||
      typeof state.verifier !== "string" || state.verifier.length < 32 || state.verifier.length > 256 ||
      (state.client !== "web" && state.client !== "desktop")) return null;
    return state as { flowId: string; verifier: string; client: "web" | "desktop" };
  } catch { return null; }
}

/**
 * Resolves the cookie name for storing pending invitation tokens, using __Host- prefix when secure.
 */
function pendingInvitationCookieName(secure: boolean): string {
  return secure ? "__Host-arden_pending_invite" : "arden_pending_invite";
}

/**
 * Creates the Set-Cookie string for a server-owned HttpOnly pending invitation token.
 */
function pendingInvitationCookie(token: string, secure: boolean): string {
  return `${pendingInvitationCookieName(secure)}=${token}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=86400`;
}

/**
 * Creates the Set-Cookie string to clear the pending invitation cookie.
 */
function clearPendingInvitationCookie(secure: boolean): string {
  return `${pendingInvitationCookieName(secure)}=; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=0`;
}

/**
 * Reads and validates a pending invitation token from request cookie headers.
 */
function readPendingInvitationCookie(header: string | undefined, secure: boolean): string | null {
  if (!header || header.length > 8192) return null;
  const prefix = `${pendingInvitationCookieName(secure)}=`;
  const value = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
  if (value && /^[A-Za-z0-9_-]{43}$/.test(value)) return value;
  return null;
}

/**
 * Clears authentication session cookies and any additional specified cookies.
 */
function clearAuthCookies(reply: FastifyReply, secure: boolean, additional: string[] = []): void {
  const names = cookieNames(secure);
  const attributes = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=0`;
  reply.header("set-cookie", [`${names.access}=; ${attributes}`, `${names.refresh}=; ${attributes}`,
    `${names.session}=; ${attributes}`, ...additional]);
}

function hasTrustedOrigin(request: FastifyRequest, trustedOrigins: string[]): boolean {
  const origin = request.headers.origin;
  return typeof origin === "string" && trustedOrigins.includes(origin);
}

async function representDraft(draft: PrivateDraft, storage: PrivateContentStorage) {
  // Decision 0034: a PDF item's file is read separately (GET …/pdf) so lists and saves stay small.
  if (draft.mimeType === "application/pdf") return representPrivateNote(draft, "");
  return representPrivateNote(draft, await storage.read(draft.sourceUri, draft.contentHash));
}

const draftBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "body"],
  properties: {
    title: { type: "string", maxLength: 800 },
    body: { type: "string", maxLength: maxBodyBytes },
    // Decision 0029: an optional active collection of the caller; otherwise 404.
    collectionId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
  },
};

function normalizeWrite(value: DraftWrite): DraftWrite | null {
  if (!isValidText(value.title, 800, maxTitleCodePoints) || !isValidText(value.body, maxBodyBytes, maxBodyBytes)) return null;
  return { title: value.title.trim() || "Untitled private note", body: value.body, collectionId: value.collectionId ?? null };
}

function normalizePatch(value: DraftPatch): DraftPatch | null {
  if (Object.keys(value).length === 0) return null;
  if (value.title !== undefined && !isValidText(value.title, 800, maxTitleCodePoints)) return null;
  if (value.body !== undefined && !isValidText(value.body, maxBodyBytes, maxBodyBytes)) return null;
  return { ...value, title: value.title === undefined ? undefined : value.title.trim() || "Untitled private note" };
}

/** Canonical base64 of a non-empty PDF within the size limit (header and trailer present), or null. */
function decodePdfBase64(encoded: string): Buffer | null {
  const bytes = Buffer.from(encoded, "base64");
  return bytes.length === 0 || bytes.length > maxPdfBytes || bytes.toString("base64") !== encoded
    || !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
    || !bytes.subarray(-1024).toString("latin1").includes("%%EOF") ? null : bytes;
}

function isValidText(value: string, maxBytes: number, maxCodePoints: number): boolean {
  return !value.includes("\u0000") && Buffer.byteLength(value, "utf8") <= maxBytes && Array.from(value).length <= maxCodePoints;
}

function ignoreMissingContent(error: unknown): null {
  if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
  throw error;
}

async function readKnowledgeContent(storage: PrivateContentStorage, sourceUri: string, contentHash: string, mimeType: string): Promise<{ body: string; pdfBase64?: string }> {
  if (mimeType === "application/pdf") {
    return { body: "", pdfBase64: (await storage.readPdf(sourceUri, contentHash)).toString("base64") };
  }
  if (mimeType === "text/plain") return { body: await storage.read(sourceUri, contentHash) };
  throw new Error("Unsupported knowledge content type");
}

function representSharedDraft(draft: SharedKnowledgeDraft, body: string) {
  return {
    management: draft.management, hasPublishedVersion: draft.hasPublishedVersion,
    ...(draft.isOriginalAuthor !== undefined ? { isOriginalAuthor: draft.isOriginalAuthor } : {}),
    ...(draft.originalAuthorDisplayName !== undefined ? { originalAuthorDisplayName: draft.originalAuthorDisplayName } : {}),
    ...(draft.activeEditor !== undefined ? { activeEditor: draft.activeEditor } : {}),
    ...(draft.canDiscardUpdate !== undefined ? { canDiscardUpdate: draft.canDiscardUpdate } : {}),
    id: draft.id,
    organizationId: draft.organizationId,
    title: draft.title,
    classification: draft.classification,
    status: "ACTIVE" as const,
    hasPendingSubmission: draft.hasPendingSubmission,
    body,
    responsibleDepartmentId: draft.responsibleDepartmentId,
    targetScopeType: draft.targetScopeType,
    targetReaders: representTargetReaders(draft.targetReaders),
    currentVersion: {
      id: draft.versionId,
      version: draft.currentVersion,
      mimeType: draft.mimeType,
      contentHash: draft.contentHash,
    },
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt.toISOString(),
  };
}

function representSharedDraftSummary(draft: SharedKnowledgeDraft) {
  return {
    canDelete: draft.canDelete ?? false,
    ...(draft.isOriginalAuthor !== undefined ? { isOriginalAuthor: draft.isOriginalAuthor } : {}),
    ...(draft.originalAuthorDisplayName !== undefined ? { originalAuthorDisplayName: draft.originalAuthorDisplayName } : {}),
    ...(draft.activeEditor !== undefined ? { activeEditor: draft.activeEditor } : {}),
    ...(draft.canDiscardUpdate !== undefined ? { canDiscardUpdate: draft.canDiscardUpdate } : {}),
    management: draft.management, hasPublishedVersion: draft.hasPublishedVersion,
    id: draft.id,
    organizationId: draft.organizationId,
    title: draft.title,
    classification: draft.classification,
    status: "ACTIVE" as const,
    responsibleDepartmentId: draft.responsibleDepartmentId,
    targetScopeType: draft.targetScopeType,
    hasPendingSubmission: draft.hasPendingSubmission,
    versionId: draft.versionId,
    mimeType: draft.mimeType,
    contentHash: draft.contentHash,
    currentVersion: draft.currentVersion,
    targetReaders: representTargetReaders(draft.targetReaders),
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt.toISOString(),
  };
}

function representSubmission(submission: SharedKnowledgeSubmission) {
  return {
    management: submission.management,
    id: submission.id,
    draftId: submission.draftId,
    snapshotVersionId: submission.snapshotVersionId,
    title: submission.title,
    classification: submission.classification,
    responsibleDepartmentId: submission.responsibleDepartmentId,
    targetScopeType: submission.targetScopeType,
    targetDepartmentId: submission.targetDepartmentId,
    proposedTargetReaders: representTargetReaders(submission.proposedTargetReaders),
    approvedTargetReaders: representTargetReaders(submission.approvedTargetReaders),
    contentHash: submission.contentHash,
    status: submission.status,
    publicationState: submission.publicationState,
    decisionComment: submission.decisionComment,
    submittedAt: submission.submittedAt.toISOString(),
    publishedVersionId: submission.publishedVersionId,
    requestType: submission.requestType,
    requestReason: submission.requestReason,
    publicationFailure: submission.publicationFailure,
    withdrawal: submission.withdrawal ? { by: submission.withdrawal.by, reason: submission.withdrawal.reason,
      at: submission.withdrawal.at.toISOString() } : null,

    ...(submission.renewal ? { renewal: submission.renewal } : {}),
  };
}

function representGovernanceView(view: GovernanceDocumentView, content: { body: string; pdfBase64?: string }) {
  return { documentId: view.documentId, publishedVersionId: view.publishedVersionId, title: view.title,
    mimeType: view.mimeType, contentHash: view.contentHash, ...content,
    responsibleDepartmentId: view.responsibleDepartmentId,
    readers: { mode: view.readerMode, departmentId: view.readerDepartmentId } };
}

/** Full selection for the author and reviewers of a draft or submission. */
function representTargetReaders(readers: ReaderSelection | null) {
  return readers ? { mode: readers.mode, departmentId: readers.departmentId, memberIds: [...readers.memberIds] } : null;
}

/** Library readers see the mode only, never who else was selected. */
function representReaderMode(readers: ReaderSelection | null) {
  return readers ? { mode: readers.mode, departmentId: readers.departmentId } : null;
}

function parseEtag(value: string | undefined): number | "missing" | null {
  if (value === undefined) return "missing";
  const match = /^"([1-9][0-9]*)"$/.exec(value);
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isSafeInteger(version) ? version : null;
}

function etag(version: number): string { return `"${version}"`; }

function normalizeSharedDraftBody(body: string): string | null {
  const parsed = parseSemanticDocument(body);
  if (!parsed.ok && body.startsWith("arden-document:")) return null;
  const digest = createHash("sha256").update(body).digest("hex").slice(0, 16);
  const converted = parsed.ok ? parsed.document : plainTextToSemanticDocument(body, (index) => `import-${digest}-${index}`);
  const validated = validateSemanticDocument(converted);
  if (!validated) return null;
  const serialized = serializeSemanticDocument(validated);
  return isValidText(serialized, maxBodyBytes, maxBodyBytes) ? serialized : null;
}

function encodeCursor(cursor: DraftCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function representPublishingPage<T extends { id: string; listCursorAt?: string }, R>(
  rows: T[], limit: number, represent: (row: T) => R,
) {
  const items = rows.slice(0, limit).map(represent);
  const last = rows[limit - 1];
  return rows.length > limit && last?.listCursorAt
    ? { items, nextCursor: encodeCursor({ updatedAt: last.listCursorAt, draftId: last.id }) }
    : { items };
}

function decodeCursor(value: string, exactTimestamp = false): DraftCursor | null {
  if (value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.updatedAt !== "string" || !Number.isFinite(Date.parse(record.updatedAt))) return null;
    if (typeof record.draftId !== "string" || !new RegExp(uuidPattern, "i").test(record.draftId)) return null;
    const normalized = new Date(record.updatedAt).toISOString();
    if (exactTimestamp && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(record.updatedAt)
      || `${record.updatedAt.slice(0, 23)}Z` !== normalized)) return null;
    return { updatedAt: exactTimestamp ? record.updatedAt : normalized, draftId: record.draftId };
  } catch {
    return null;
  }
}

function safeError(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

function safeErrorType(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

function isValidLabel(value: string, maxLength: number): boolean {
  return value.length > 0 && value.length <= maxLength && !value.includes("\u0000");
}

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function isCheckViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23514";
}

function resourceNotAvailable(requestId: string) {
  return safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.", requestId);
}

function authUnavailable(reply: FastifyReply, request: FastifyRequest) {
  return reply.code(503).send(safeError("AUTH_UNAVAILABLE", "Authentication is temporarily unavailable.", request.id));
}
