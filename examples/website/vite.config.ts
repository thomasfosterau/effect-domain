import { defineConfig } from "vite-plus";
import { packageConfig } from "../../vite.package.ts";

const { run, test } = packageConfig("examples/website", { integration: true });

/**
 * The shared package tasks this example has: nothing is published, so it has
 * no build or docgen. The integration suite covers its server and storage, so
 * the unit suites report coverage without a threshold.
 */
export default defineConfig({
  run: {
    tasks: {
      check: run.tasks.check,
      "test:unit": run.tasks["test:unit"],
      "test:coverage": run.tasks["test:coverage"],
      "test:integration": run.tasks["test:integration"],
    },
  },
  test: { ...test, coverage: { ...test.coverage, thresholds: {} } },
});
