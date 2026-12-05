import type { FastifyBaseLogger } from "fastify";
import { broadcastSessionChange, type NotificationRealtimeConfiguration } from "./realtime.js";

/** Best-effort hints after a committed IAM write; visible clients also periodically reconcile their session. */
export function sessionLiveUpdates(configuration: NotificationRealtimeConfiguration | null, logger: FastifyBaseLogger,
  send = broadcastSessionChange) {
  const pending = new Set<Promise<void>>();
  return {
    changed(organizationId: string, membershipId: string) {
      if (!configuration) return;
      const task = send(configuration, { organizationId, membershipId }).catch(() => {
        logger.warn("A session update hint could not be delivered; the client will reconcile from Core");
      }).finally(() => { pending.delete(task); });
      pending.add(task);
    },
    async close() { while (pending.size) await Promise.all([...pending]); },
  };
}
