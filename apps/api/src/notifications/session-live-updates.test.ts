import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { broadcastSessionChange } from "./realtime.js";
import { sessionLiveUpdates } from "./session-live-updates.js";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const membershipId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const configuration = { endpoint: "https://realtime.example.test/realtime/v1", namespace: "test",
  signingKey: new TextEncoder().encode("a".repeat(64)) };

it("sends a data-free session hint only to the changed membership's private channel", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
  await broadcastSessionChange(configuration, { organizationId, membershipId }, fetcher);
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ messages: [{
    topic: `arden-notifications:test:${organizationId}:${membershipId}`, event: "session-changed",
    payload: { kind: "session" }, private: true,
  }] });
  await expect(broadcastSessionChange(configuration, { organizationId, membershipId: "invalid" }, fetcher)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledOnce();
});

it("contains delivery failures, drains shutdown work, and does nothing without configuration", async () => {
  const app = Fastify();
  try {
    const warning = vi.spyOn(app.log, "warn");
    const send = vi.fn<typeof broadcastSessionChange>().mockRejectedValue(new Error("private provider detail"));
    const live = sessionLiveUpdates(configuration, app.log, send);
    live.changed(organizationId, membershipId); await live.close();
    expect(send).toHaveBeenCalledExactlyOnceWith(configuration, { organizationId, membershipId });
    expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("reconcile from Core"));
    const disabled = sessionLiveUpdates(null, app.log, send);
    disabled.changed(organizationId, membershipId); await disabled.close();
    expect(send).toHaveBeenCalledOnce();
  } finally { await app.close(); }
});
