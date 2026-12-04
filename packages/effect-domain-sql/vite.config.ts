import { packageConfig } from "../../vite.package.ts";

// The shared tasks, plus `test:integration` against PostgreSQL; see vite.package.ts.
// The unit suite runs on node:sqlite, in memory.
export default packageConfig("packages/effect-domain-sql", { integration: true });
