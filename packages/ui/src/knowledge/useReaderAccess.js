import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ApiError } from "../shared/api-client";
import { checkReaderSummaryAccess } from "../shared/reader-summary-api";
export class ReaderAccessInterrupted extends Error {
}
/** One ephemeral access checkpoint for the exact mounted reader, not a server read grant. */
export class ReaderAccessSession {
    options;
    key;
    hidden = false;
    epoch = 0;
    checkedEpoch = 0;
    revision = 0;
    denied = false;
    listeners = new Set();
    pending = null;
    constructor(options) {
        this.options = options;
        this.key = readerAccessKey(options);
    }
    get needsCheck() { return this.denied || this.checkedEpoch !== this.epoch; }
    snapshot = () => this.revision;
    subscribe = (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    notify() { this.revision++; this.listeners.forEach(listener => listener()); }
    interrupt() { this.epoch++; this.pending?.controller.abort(); this.pending = null; }
    suspend(hidden) {
        if (this.hidden === hidden)
            return;
        this.hidden = hidden;
        if (hidden)
            this.interrupt();
        this.notify();
    }
    stop() { if (this.pending)
        this.interrupt(); }
    deny() {
        if (this.denied)
            return false;
        this.denied = true;
        this.checkedEpoch = -1;
        this.notify();
        return true;
    }
    check = (force = false) => {
        if (!this.key || !this.options || this.denied)
            return Promise.reject(new ApiError(404, "This document is unavailable."));
        if (this.hidden)
            return Promise.reject(new ReaderAccessInterrupted());
        if (this.pending)
            return this.pending.work;
        if (!force && !this.needsCheck)
            return Promise.resolve();
        const epoch = this.epoch, controller = new AbortController();
        this.checkedEpoch = -1;
        const work = checkReaderSummaryAccess(this.options.platform, this.options.context, controller.signal)
            .then(() => {
            if (this.epoch !== epoch)
                throw new ReaderAccessInterrupted();
            if (this.denied)
                throw new ApiError(404, "This document is unavailable.");
            this.checkedEpoch = epoch;
        }).catch((cause) => {
            if (this.epoch !== epoch)
                throw new ReaderAccessInterrupted();
            throw cause;
        }).finally(() => {
            if (this.pending?.controller === controller) {
                this.pending = null;
                this.notify();
            }
        });
        this.pending = { controller, work };
        this.notify();
        return work;
    };
}
function readerAccessKey(options) {
    return options?.active ? JSON.stringify([options.platform, options.context.organizationId,
        options.context.documentId, options.context.versionId, options.context.contentHash]) : null;
}
export function useReaderAccess(options) {
    const key = readerAccessKey(options);
    // Equal scalar identities deliberately retain one session across parent renders/panels.
    const session = useMemo(() => new ReaderAccessSession(options), [key]);
    useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
    useEffect(() => {
        const visibility = () => session.suspend(document.visibilityState === "hidden");
        visibility();
        document.addEventListener("visibilitychange", visibility);
        return () => { document.removeEventListener("visibilitychange", visibility); session.stop(); };
    }, [session]);
    return session;
}
