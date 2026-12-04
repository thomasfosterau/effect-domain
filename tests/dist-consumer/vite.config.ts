import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // Type-checks the emitted declarations; depends on the build so
      // `vp run check` at the root always exercises fresh `dist/` output.
      check: {
        command: "tsc -p tsconfig.check.json",
        dependsOn: [
          "@thomasfosterau/effect-domain#build",
          "@thomasfosterau/effect-domain-drizzle-pg#build",
          "@thomasfosterau/effect-domain-alchemy#build",
          "@thomasfosterau/effect-domain-sql#build",
        ],
        cache: {
          input: [
            { auto: true },
            "!node_modules/**",
            // `tsc` probes for `packages/*/node_modules` while resolving the
            // emitted declarations' imports; vitest creates it (`.vite`).
            { pattern: "!packages/effect-domain/node_modules", base: "workspace" as const },
            {
              pattern: "!packages/effect-domain-drizzle-pg/node_modules",
              base: "workspace" as const,
            },
            {
              pattern: "!packages/effect-domain-alchemy/node_modules",
              base: "workspace" as const,
            },
            {
              pattern: "!packages/effect-domain-sql/node_modules",
              base: "workspace" as const,
            },
            { pattern: "packages/*/dist/**", base: "workspace" as const },
            { pattern: "pnpm-lock.yaml", base: "workspace" as const },
          ],
          output: [],
        },
      },
    },
  },
});
