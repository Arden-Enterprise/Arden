import { randomUUID } from "node:crypto";
import {
  accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, accountPasswordRequirementsMessage,
  meetsAccountPasswordRequirements,
} from "@arden/domain";
import { isNormalizedEmail } from "../email-address.js";
import type { SystemAuthDatabase } from "./database.js";
import { hashSystemAdminPassword } from "./password.js";

/** What the operator supplies to reset Root (decision 0041). */
export type RootRecoveryInput = { email: string; fullName: string; password: string };

export class RootRecoveryError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "ROOT_NOT_SET_UP", message: string) { super(message); }
}

/** Parses `--email <address> --full-name <name>`; the password never comes from the command line. */
export function parseRootRecoveryArguments(args: readonly string[]): { email: string; fullName: string } {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if ((flag !== "--email" && flag !== "--full-name") || value === undefined || values.has(flag)) {
      throw new RootRecoveryError("INVALID_INPUT", "Usage: recover-root --email <address> --full-name <name> (password on standard input)");
    }
    values.set(flag, value);
  }
  const email = values.get("--email");
  const fullName = values.get("--full-name");
  if (email === undefined || fullName === undefined) {
    throw new RootRecoveryError("INVALID_INPUT", "Usage: recover-root --email <address> --full-name <name> (password on standard input)");
  }
  return { email, fullName };
}

/** Validates like First-Time Setup, so a recovered Root can sign in through the normal form. */
export function validateRootRecovery(input: RootRecoveryInput): RootRecoveryInput {
  const email = input.email.trim().toLowerCase();
  if (!isNormalizedEmail(email)) throw new RootRecoveryError("INVALID_INPUT", "Enter a valid email address.");
  const fullName = input.fullName.trim();
  if (!fullName || fullName.length > 200) throw new RootRecoveryError("INVALID_INPUT", "Enter Root's name.");
  if (input.password.length > accountPasswordMaximumLength) {
    throw new RootRecoveryError("INVALID_INPUT", accountPasswordMaximumLengthMessage);
  }
  if (!meetsAccountPasswordRequirements(input.password)) {
    throw new RootRecoveryError("INVALID_INPUT", accountPasswordRequirementsMessage);
  }
  return { email, fullName, password: input.password };
}

/**
 * Decision 0041: resets the installation's single Root through `arden_system.recover_root`. Root keeps its identity,
 * memberships and history; its email, name and password are replaced, its sessions end and the reset is audited.
 */
export async function recoverRoot(database: SystemAuthDatabase, input: RootRecoveryInput,
  requestId = `cli-${randomUUID()}`): Promise<{ rootId: string }> {
  const valid = validateRootRecovery(input);
  const passwordHash = await hashSystemAdminPassword(valid.password);
  try {
    return await database.transaction("setup", {}, async (client) => {
      const result = await client.query<{ root_id: string }>(
        "SELECT arden_system.recover_root($1, $2, $3, $4) AS root_id", [valid.email, valid.fullName, passwordHash, requestId]);
      return { rootId: result.rows[0]!.root_id };
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P0002") throw new RootRecoveryError("ROOT_NOT_SET_UP", "No Root exists yet. Complete First-Time Setup instead.");
    if (code === "23505") throw new RootRecoveryError("INVALID_INPUT", "That email address is already in use.");
    throw error;
  }
}
