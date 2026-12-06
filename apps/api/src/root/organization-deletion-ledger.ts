import { randomUUID } from "node:crypto";
import { link, lstat, open, readFile, readdir, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export type DeletionLedgerEntry = {
  organizationId: string;
  operationId: string;
  requestedAt: string;
  deleteAfter: string;
  rootId: string;
};

type Transition = "SCHEDULED" | "CONFIRMED" | "CANCELLING" | "CANCELLED" | "PURGING";
export type DeletionRestoreEntry = DeletionLedgerEntry & { outcome: "REAPPLY" | "AMBIGUOUS" | "CANCELLED" };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const recoveryWindowMs = 720 * 60 * 60 * 1000;

function validate(entry: DeletionLedgerEntry): void {
  if (!entry || ![entry.organizationId, entry.operationId, entry.rootId].every(value => uuidPattern.test(value))
    || Date.parse(entry.deleteAfter) - Date.parse(entry.requestedAt) !== recoveryWindowMs) {
    throw new Error("Invalid deletion ledger entry");
  }
}

export class OrganizationDeletionLedger {
  constructor(private readonly directory: string, private readonly installationId: string) {
    if (!isAbsolute(directory) || !uuidPattern.test(installationId)) throw new Error("Invalid deletion ledger configuration");
  }

  async check(): Promise<void> {
    const marker = join(this.directory, "installation-id");
    if (!(await lstat(this.directory)).isDirectory() || !(await lstat(marker)).isFile()
      || (await readFile(marker, "utf8")).trim() !== this.installationId) {
      throw new Error("Deletion ledger is unavailable for this installation");
    }
  }

  async record(transition: Transition, entry: DeletionLedgerEntry): Promise<void> {
    validate(entry);
    await this.check();
    const destination = join(this.directory, `${entry.operationId}.${transition}.json`);
    const temporary = join(this.directory, `.pending-${randomUUID()}`);
    const content = JSON.stringify(entry);
    try {
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally { await handle.close(); }
      try {
        await link(temporary, destination);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (await readFile(destination, "utf8") !== content) throw new Error("Conflicting deletion ledger entry");
      }
      if (process.platform !== "win32") {
        const directory = await open(this.directory, "r");
        try { await directory.sync(); }
        finally { await directory.close(); }
      }
    } finally {
      await unlink(temporary).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      });
    }
  }

  /** An ambiguous schedule stays closed on restore. A purge commitment overrides a cancellation. */
  async outstanding(): Promise<DeletionRestoreEntry[]> {
    await this.check();
    const operations = new Map<string, { entry: DeletionLedgerEntry; states: Set<string> }>();
    for (const name of await readdir(this.directory)) {
      if (name === "installation-id" || name.startsWith(".pending-")) continue;
      const match = /^([0-9a-f-]{36})\.(SCHEDULED|CONFIRMED|CANCELLING|CANCELLED|PURGING)\.json$/.exec(name);
      if (!match) throw new Error("Deletion ledger has an unexpected entry");
      const path = join(this.directory, name);
      if (!(await lstat(path)).isFile()) throw new Error("Deletion ledger entry is not a regular file");
      const entry = JSON.parse(await readFile(path, "utf8")) as DeletionLedgerEntry;
      validate(entry);
      const [operationId, state] = match.slice(1);
      if (entry.operationId !== operationId) throw new Error("Deletion ledger entry does not match its name");
      const operation = operations.get(operationId) ?? { entry, states: new Set<string>() };
      if (JSON.stringify(operation.entry) !== JSON.stringify(entry)) throw new Error("Conflicting deletion ledger entry");
      operation.states.add(state);
      operations.set(operationId, operation);
    }
    return [...operations.values()]
      .map(({ entry, states }) => ({
        ...entry, outcome: states.has("PURGING") ? "REAPPLY" : states.has("CANCELLED") ? "CANCELLED"
          : states.has("CONFIRMED") && !states.has("CANCELLING") ? "REAPPLY" : "AMBIGUOUS",
      }));
  }
}
