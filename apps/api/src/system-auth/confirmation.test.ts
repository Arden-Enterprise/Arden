import { describe, expect, it } from "vitest";
import { createSystemPasswordConfirmer } from "./confirmation.js";
import { hashSystemAdminPassword, PasswordWorkLimiter } from "./password.js";
import type { SystemAuthStore, ThrottleScope } from "./store.js";

const actor = { adminId: "11111111-1111-4111-8111-111111111111", sessionId: "session", canManageSystemAdmins: true };
const account = { id: actor.adminId, email: "root@example.test", fullName: "Root", status: "ACTIVE" as const,
  canManageSystemAdmins: true };

async function fakeStore(options: { sessionActive?: boolean; lockedFor?: number; hashOwner?: string } = {}) {
  const passwordHash = await hashSystemAdminPassword("correct horse battery");
  const events: string[] = [];
  const store = {
    async getActiveSession(sessionId: string) {
      return options.sessionActive === false || sessionId !== actor.sessionId ? null
        : { session: { sessionId, expiresAt: new Date(Date.now() + 60_000) }, account };
    },
    async throttleState(scope: ThrottleScope, key: string) {
      events.push(`state:${scope}:${key}`);
      return options.lockedFor ? { retryAfterSeconds: options.lockedFor } : null;
    },
    async authenticateByEmail() {
      return { account: { ...account, id: options.hashOwner ?? account.id }, passwordHash };
    },
    async recordThrottleFailure(scope: ThrottleScope, key: string) { events.push(`fail:${scope}:${key}`); return null; },
    async clearThrottle(scope: ThrottleScope, key: string) { events.push(`clear:${scope}:${key}`); },
  } as unknown as SystemAuthStore;
  return { store, events };
}

describe("Root password confirmation (ADR 0042)", () => {
  it("confirms the current password and clears the shared sign-in throttle", async () => {
    const { store, events } = await fakeStore();
    const confirm = createSystemPasswordConfirmer(store, new PasswordWorkLimiter());
    await expect(confirm(actor, "correct horse battery")).resolves.toEqual({ result: "CONFIRMED" });
    expect(events).toEqual(["state:sign-in:root@example.test", "clear:sign-in:root@example.test"]);
  });

  it("counts a wrong password against the sign-in throttle", async () => {
    const { store, events } = await fakeStore();
    const confirm = createSystemPasswordConfirmer(store, new PasswordWorkLimiter());
    await expect(confirm(actor, "wrong")).resolves.toEqual({ result: "INCORRECT" });
    expect(events).toContain("fail:sign-in:root@example.test");
  });

  it("refuses an ended session, a locked address, a busy limiter and another administrator's hash", async () => {
    const ended = await fakeStore({ sessionActive: false });
    await expect(createSystemPasswordConfirmer(ended.store, new PasswordWorkLimiter())(actor, "correct horse battery"))
      .resolves.toEqual({ result: "SESSION_ENDED" });
    await expect(createSystemPasswordConfirmer(undefined, new PasswordWorkLimiter())(actor, "x"))
      .resolves.toEqual({ result: "SESSION_ENDED" });
    const locked = await fakeStore({ lockedFor: 30 });
    await expect(createSystemPasswordConfirmer(locked.store, new PasswordWorkLimiter())(actor, "correct horse battery"))
      .resolves.toEqual({ result: "THROTTLED", retryAfterSeconds: 30 });
    const busy = await fakeStore();
    await expect(createSystemPasswordConfirmer(busy.store, new PasswordWorkLimiter(0))(actor, "correct horse battery"))
      .resolves.toEqual({ result: "BUSY" });
    const foreign = await fakeStore({ hashOwner: "22222222-2222-4222-8222-222222222222" });
    await expect(createSystemPasswordConfirmer(foreign.store, new PasswordWorkLimiter())(actor, "correct horse battery"))
      .resolves.toEqual({ result: "INCORRECT" });
  });
});
