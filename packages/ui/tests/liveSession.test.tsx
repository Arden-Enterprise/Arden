// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { useLiveSession } from "../src/app/useLiveSession";
import { liveReconciliationMs } from "../src/shared/useLiveRefresh";

const session: api.CurrentSession = { actor: { id: "user" }, account: { passwordSetupRequired: false }, memberships: [
  { organization: { id: "org", name: "QA" }, status: "active", departmentName: "Engineering",
    roleNames: ["Engineering Member"], roleCodes: ["MEMBER"], canReview: true, canUsePrivateWorkspace: true },
] };
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it.each(["web", "desktop"] as const)("refreshes department, role and reviewer eligibility in place on %s", async platform => {
  vi.useFakeTimers();
  vi.spyOn(api, "currentSession").mockResolvedValue(session);
  const apply = vi.fn(); const expired = vi.fn();
  renderHook(() => useLiveSession(platform, "user", "org", apply, expired));
  await act(async () => { vi.advanceTimersByTime(liveReconciliationMs); });
  expect(apply).toHaveBeenCalledWith(session);
  expect(expired).not.toHaveBeenCalled();
});

it("ignores an old organization's response and does not sign out on a transient failure", async () => {
  let finish!: (value: api.CurrentSession) => void;
  const load = vi.spyOn(api, "currentSession").mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const apply = vi.fn(); const expired = vi.fn();
  const view = renderHook(({ org }) => useLiveSession("web", "user", org, apply, expired), { initialProps: { org: "org" } });
  let pending!: Promise<void>;
  act(() => { pending = view.result.current(); });
  view.rerender({ org: "other" });
  await act(async () => { finish(session); await pending; });
  expect(apply).not.toHaveBeenCalled();
  load.mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await view.result.current(); });
  expect(expired).not.toHaveBeenCalled();
  load.mockRejectedValueOnce(new api.ApiError(401, "Session ended"));
  await act(async () => { await view.result.current(); });
  expect(expired).toHaveBeenCalledOnce();
});
