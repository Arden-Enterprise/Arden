import type { Pool } from "pg";
import { PgSystemConsoleStore, type SystemConsoleStore } from "../system-console/store.js";
import { PgRootAccessStore, type RootAccessStore } from "../root/store.js";
import { PgOrganizationDeletionStore, type OrganizationDeletionStore } from "../root/organization-deletion.js";
import type { OrganizationDeletionLedger } from "../root/organization-deletion-ledger.js";
import { SystemAuthDatabase } from "./database.js";
import { PgSystemAuthStore, type SystemAuthStore } from "./store.js";

/** Everything that reads `arden_system`; all of it shares the dedicated system-auth pool. */
export type SystemAdministrationServices = {
  auth: SystemAuthStore;
  console: SystemConsoleStore;
  /** Decision 0041: Root access to organizations through reviewed `arden_system` routines. */
  root?: RootAccessStore;
  /** ADR 0044: Root organization-deletion lifecycle through reviewed `arden_system` routines. */
  organizationDeletion?: OrganizationDeletionStore;
};

export function createSystemAdministrationServices(pool: Pool, ledger?: OrganizationDeletionLedger): SystemAdministrationServices {
  const database = new SystemAuthDatabase(pool);
  return {
    auth: new PgSystemAuthStore(database),
    console: new PgSystemConsoleStore(database),
    root: new PgRootAccessStore(database),
    organizationDeletion: new PgOrganizationDeletionStore(database, ledger),
  };
}
