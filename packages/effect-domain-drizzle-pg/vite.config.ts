import { packageConfig } from "../../vite.package.ts";

// The shared tasks, plus `test:integration` against PostgreSQL; see vite.package.ts.
export default packageConfig("packages/effect-domain-drizzle-pg", { integration: true });
