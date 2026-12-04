import { defineConfig } from "vitest/config";
import { apiTestFilesRunInParallel } from "./shared-database-test-scheduling.js";

const parallel = apiTestFilesRunInParallel(process.env.ARDEN_TEST_DATABASE_URL);
const windowsCi = process.platform === "win32" && process.env.CI === "true";

export default defineConfig({
  test: {
    // Vitest forces one worker when file parallelism is off, so cleanup in one
    // integration file cannot overlap another file's writes on the shared database.
    fileParallelism: parallel,
    // Test files launch PDF child processes with production deadlines. Running those files concurrently on
    // Windows CI starves the child processes during the workspace-wide test command.
    maxWorkers: windowsCi ? 1 : undefined,
    testTimeout: windowsCi ? 10_000 : undefined,
  },
});
