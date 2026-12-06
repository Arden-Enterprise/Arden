import type { PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import { PgNotificationStore } from "./store.js";

const userId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const notificationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const publicationId = "abababab-abab-4aba-8aba-abababababab";

describe("PostgreSQL notification store", () => {
  it("returns the correction locator only with a readable handoff for the exact current publication", async () => {
    const row = { notification_id: notificationId, event_type: "MAINTENANCE_CASE_UPDATED", resource_type: "DOCUMENT",
      resource_id: publicationId, case_message: "Correct the expense limit.", case_reporter: false,
      event_key: `maintenance:handoff:${notificationId}:r2:v${publicationId}:p2:o18:n7`,
      handoff_version_id: publicationId, handoff_content_hash: "a".repeat(64),
      created_at: new Date("2026-12-02T10:00:00.000Z"), read_at: null };
    const client = { query: vi.fn(async (query: string) => {
      if (query.includes("SELECT 1")) return { rows: [{}], rowCount: 1 };
      if (query.includes("unread_count")) return { rows: [{ unread_count: "3" }] };
      return { rows: [row, { ...row, handoff_version_id: notificationId }, { ...row, case_message: null }] };
    }) };
    const store = new PgNotificationStore(async (_user, _organization, work) => work(client as unknown as PoolClient));
    const page = await store.list(userId, organizationId, { cursor: null, unreadOnly: false, limit: 10, visibleReviewIds: [] });
    expect(page?.items[0]?.maintenance?.correction).toEqual({ page: 2, offset: 18, length: 7, contentHash: "a".repeat(64) });
    expect(page?.items[1]?.maintenance?.correction).toBeUndefined();
    expect(page?.items[2]?.maintenance).toBeUndefined();
    expect(page?.items[0]).not.toHaveProperty("eventKey");
  });

  it("maps the immutable approval comparison for Core without exposing a reader list", async () => {
    const client = { query: vi.fn(async (query: string) => {
      if (query.includes("SELECT 1")) return { rows: [{}], rowCount: 1 };
      if (query.includes("unread_count")) return { rows: [{ unread_count: "1" }], rowCount: 1 };
      return { rows: [{ notification_id: notificationId, event_type: "REVIEW_APPROVED", resource_type: "SUBMISSION",
        resource_id: publicationId, submission_title: "Onboarding guide", submission_document_id: publicationId,
        readers_narrowed: true, created_at: new Date("2026-12-02T10:00:00.000Z"), read_at: null }] };
    }) };
    const store = new PgNotificationStore(async (_user, _organization, work) => work(client as unknown as PoolClient));
    const page = await store.list(userId, organizationId, { cursor: null, unreadOnly: false, limit: 10, visibleReviewIds: [] });
    expect(page?.items[0]?.approval).toEqual({ title: "Onboarding guide", documentId: publicationId, readersNarrowed: true });
  });
  it("maps share name and title for Core to authorize before presenting", async () => {
    const client = { query: vi.fn(async (query: string) => {
      if (query.includes("SELECT 1")) return { rows: [{}], rowCount: 1 };
      if (query.includes("unread_count")) return { rows: [{ unread_count: "1" }], rowCount: 1 };
      return { rows: ["DOCUMENT_SHARED_PERSONAL", "DOCUMENT_SHARED_GROUP"].map((event_type, index) => ({
        notification_id: index === 0 ? notificationId : "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        event_type, resource_type: "PUBLICATION", resource_id: publicationId,
        publication_title: "Contract review procedure", shared_by_name: "Ava Patel",
        created_at: new Date("2026-11-22T08:00:00.000Z"), read_at: null,
      })), rowCount: 2 };
    }) };
    const store = new PgNotificationStore(async (_user, _organization, work) => work(client as unknown as PoolClient));

    const page = await store.list(userId, organizationId,
      { cursor: null, unreadOnly: false, limit: 10, visibleReviewIds: [] });

    expect(page?.items).toEqual([
      expect.objectContaining({ id: notificationId, type: "DOCUMENT_SHARED_PERSONAL",
        resourceId: publicationId, publicationTitle: "Contract review procedure", sharedByName: "Ava Patel" }),
      expect.objectContaining({ type: "DOCUMENT_SHARED_GROUP", resourceId: publicationId,
        publicationTitle: "Contract review procedure", sharedByName: "Ava Patel" }),
    ]);
    expect(JSON.stringify(client.query.mock.calls.at(-1)?.[0])).toContain("n.publication_title, n.shared_by_name");
  });
  it("maps the administrator name, title and reason of 0041 access notices", async () => {
    const client = { query: vi.fn(async (query: string) => {
      if (query.includes("SELECT 1")) return { rows: [{}], rowCount: 1 };
      if (query.includes("unread_count")) return { rows: [{ unread_count: "2" }], rowCount: 1 };
      return { rows: [
        { notification_id: notificationId, event_type: "PUBLICATION_WITHDRAWN", resource_type: "DOCUMENT",
          resource_id: publicationId, publication_title: "Pay bands", shared_by_name: "Ivy Admin",
          request_reason: "Out of date", created_at: new Date("2026-11-22T08:00:00.000Z"), read_at: null },
        { notification_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", event_type: "ADMIN_DEPARTMENT_CHANGED",
          resource_type: "DEPARTMENT", resource_id: publicationId, publication_title: null, shared_by_name: "Ivy Admin",
          request_reason: null, created_at: new Date("2026-11-22T07:00:00.000Z"), read_at: null },
      ], rowCount: 2 };
    }) };
    const store = new PgNotificationStore(async (_user, _organization, work) => work(client as unknown as PoolClient));
    const page = await store.list(userId, organizationId,
      { cursor: null, unreadOnly: false, limit: 10, visibleReviewIds: [] });
    expect(page?.items).toEqual([
      expect.objectContaining({ type: "PUBLICATION_WITHDRAWN", publicationTitle: "Pay bands", sharedByName: "Ivy Admin",
        requestReason: "Out of date" }),
      expect.objectContaining({ type: "ADMIN_DEPARTMENT_CHANGED", sharedByName: "Ivy Admin" }),
    ]);
    expect(page?.items[1]).not.toHaveProperty("publicationTitle");
  });
});
