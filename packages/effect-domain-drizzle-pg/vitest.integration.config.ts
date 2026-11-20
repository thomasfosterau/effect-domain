import { defineConfig } from "vite-plus";

/**
 * The PostgreSQL suite (`test:integration`): one database, provisioned once by
 * the global setup and shared by the files, which therefore run one at a time.
 */
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
