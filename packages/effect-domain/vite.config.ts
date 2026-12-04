import { packageConfig } from "../../vite.package.ts";

// The tasks (check, build, test:unit, docgen, test:coverage) and the vitest
// settings every package shares, plus `test:integration`, the SQL ports
// against PostgreSQL; see vite.package.ts. The unit suites run the SQL ports
// on node:sqlite, in memory.
export default packageConfig("packages/effect-domain", { integration: true });
