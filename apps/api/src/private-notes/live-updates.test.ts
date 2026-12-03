import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { DirectShareStore, OwnerShares } from "./direct-share-store.js";
import { privateItemLiveUpdates } from "./live-updates.js";
import { broadcastSharedItemChange } from "../notifications/realtime.js";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const membershipId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const itemId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const config = { endpoint: "https://realtime.example.test/realtime/v1", signingKey: new TextEncoder().encode("a".repeat(64)), namespace: "test" };
const person = { membershipId, shareId: itemId, name: "Reader", email: null, active: true, sharedAt: new Date(0) };
const shares: OwnerShares = { settings: { enabled: true, recipientLimit: 10 }, recipients: [person, person, { ...person, membershipId: itemId, active: false }] };

describe("private item live updates", () => {
  it("sends only an item id to the recipient's private channel", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    await broadcastSharedItemChange(config, { organizationId, membershipId, itemId }, fetcher);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ messages: [{
      topic: `arden-notifications:test:${organizationId}:${membershipId}`,
      event: "shared-item-changed", payload: { itemId }, private: true,
    }] });
    await expect(broadcastSharedItemChange(config, { organizationId, membershipId, itemId: "invalid" }, fetcher)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("authorizes the owner lookup, deduplicates active recipients and contains delivery failures", async () => {
    const listShares = vi.fn().mockResolvedValueOnce(shares).mockResolvedValueOnce(null);
    const app = Fastify();
    const warning = vi.spyOn(app.log, "warn");
    const send = vi.fn<typeof broadcastSharedItemChange>().mockRejectedValue(new Error("private provider detail"));
    const live = privateItemLiveUpdates({ listShares } as unknown as DirectShareStore, config, app.log, send);
    live.saved("owner", organizationId, itemId);
    await live.close();
    expect(listShares).toHaveBeenCalledWith("owner", organizationId, itemId);
    expect(send).toHaveBeenCalledExactlyOnceWith(config, { organizationId, membershipId, itemId });
    expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("reconcile from Core"));
    live.saved("bystander", organizationId, itemId);
    await live.close();
    expect(send).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("does no lookups or broadcasts when realtime is not configured", async () => {
    const app = Fastify();
    const listShares = vi.fn();
    const send = vi.fn<typeof broadcastSharedItemChange>();
    const live = privateItemLiveUpdates({ listShares } as unknown as DirectShareStore, null, app.log, send);
    live.saved("owner", organizationId, itemId);
    live.changed(organizationId, itemId, shares);
    await live.close();
    expect(listShares).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await app.close();
  });
});
