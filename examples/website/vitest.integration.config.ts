import { defineConfig } from "vite-plus";

/** The served tiers over PostgreSQL, on the migrated database the global setup creates. */
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: [
      "../../packages/effect-domain/tests/integration/global-setup.ts",
      "tests/integration/global-setup.ts",
    ],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
