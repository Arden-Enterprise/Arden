import { PasswordWorkLimiter, verifySystemAdminPassword } from "./password.js";
import type { SystemActor } from "./routes.js";
import type { SystemAuthStore } from "./store.js";

export type PasswordConfirmation =
  | { result: "CONFIRMED" }
  | { result: "INCORRECT" }
  | { result: "SESSION_ENDED" }
  | { result: "THROTTLED"; retryAfterSeconds: number }
  | { result: "BUSY" };

/** Re-checks the signed-in administrator's current password before an irreversible action. */
export type SystemPasswordConfirmer = (actor: SystemActor, password: string) => Promise<PasswordConfirmation>;

/**
 * An old session alone cannot confirm: the session must still be active and the password must match the
 * administrator's current hash. Failures share the sign-in throttle for that address, so confirmation is not a
 * second, unthrottled password oracle, and scrypt work stays bounded by the same limiter as sign-in.
 */
export function createSystemPasswordConfirmer(store: SystemAuthStore | undefined,
  passwordWork: PasswordWorkLimiter): SystemPasswordConfirmer {
  return async (actor, password) => {
    if (!store) return { result: "SESSION_ENDED" };
    const active = await store.getActiveSession(actor.sessionId);
    if (!active || active.account.id !== actor.adminId) return { result: "SESSION_ENDED" };
    const email = active.account.email;
    const locked = await store.throttleState("sign-in", email);
    if (locked) return { result: "THROTTLED", retryAfterSeconds: locked.retryAfterSeconds };
    const checked = await passwordWork.run(async () => {
      const found = await store.authenticateByEmail(email);
      return verifySystemAdminPassword(password, found?.account.id === actor.adminId ? found.passwordHash : null);
    });
    if (!checked) return { result: "BUSY" };
    if (!checked.value) {
      await store.recordThrottleFailure("sign-in", email);
      return { result: "INCORRECT" };
    }
    await store.clearThrottle("sign-in", email);
    return { result: "CONFIRMED" };
  };
}
