import type { FastifyBaseLogger } from "fastify";
import { broadcastSharedItemChange, type NotificationRealtimeConfiguration } from "../notifications/realtime.js";
import type { DirectShareStore, OwnerShares } from "./direct-share-store.js";

/** Best-effort hints after commit; missed delivery is reconciled by the reader's periodic authorized read. */
export function privateItemLiveUpdates(store: DirectShareStore | undefined,
  configuration: NotificationRealtimeConfiguration | null, logger: FastifyBaseLogger,
  send = broadcastSharedItemChange) {
  const pending = new Set<Promise<void>>();
  const track = (operation: Promise<void>) => {
    const task = operation.catch(() => {
      logger.warn("A shared item update could not be delivered; recipients will reconcile from Core");
    }).finally(() => { pending.delete(task); });
    pending.add(task);
  };
  const changed = (organizationId: string, itemId: string, shares: OwnerShares) => {
    if (!configuration) return;
    for (const membershipId of new Set(shares.recipients.filter(person => person.active).map(person => person.membershipId))) {
      track(send(configuration, { organizationId, membershipId, itemId }));
    }
  };
  return {
    changed,
    saved(userId: string, organizationId: string, itemId: string) {
      if (!configuration || !store) return;
      track(store.listShares(userId, organizationId, itemId).then(shares => {
        if (shares) changed(organizationId, itemId, shares);
      }));
    },
    async close() { while (pending.size) await Promise.all([...pending]); },
  };
}
