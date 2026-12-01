/**
 * Decision 0041 server recovery command for a lost Root account:
 *
 *   printf '%s\n' "$NEW_PASSWORD" | node dist/system-auth/recover-root.js --email root@example.org --full-name "Root"
 *
 * Run it on the server, with the same `ARDEN_SYSTEM_AUTH_DATABASE_URL` the API uses; access to that secret is the proof
 * of owning the installation. The password is read from standard input so it never appears in the process list or
 * shell history. Every Root session ends and the reset is recorded as `ROOT_RECOVERED`.
 */
import { Pool } from "pg";
import { SystemAuthDatabase } from "./database.js";
import { parseRootRecoveryArguments, recoverRoot, RootRecoveryError } from "./recovery.js";

async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new RootRecoveryError("INVALID_INPUT", "Pipe the new password on standard input; it is not read from a terminal.");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function main(): Promise<number> {
  const production = process.env.NODE_ENV === "production";
  const url = process.env.ARDEN_SYSTEM_AUTH_DATABASE_URL?.trim() || (production ? "" : process.env.DATABASE_URL?.trim() ?? "");
  if (!url) {
    console.error("ARDEN_SYSTEM_AUTH_DATABASE_URL is required to recover Root.");
    return 2;
  }
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const { email, fullName } = parseRootRecoveryArguments(process.argv.slice(2));
    await recoverRoot(new SystemAuthDatabase(pool), { email, fullName, password: await readPassword() });
    console.log("Root was reset. Sign in to the System Console with the new email and password.");
    return 0;
  } catch (error) {
    if (error instanceof RootRecoveryError) {
      console.error(error.message);
      return error.code === "ROOT_NOT_SET_UP" ? 3 : 2;
    }
    console.error("Root recovery failed. The outcome may be unknown if the connection dropped during commit; verify Root sign-in or administration audit logs before retrying.");
    return 1;
  } finally {
    await pool.end();
  }
}

process.exitCode = await main();
