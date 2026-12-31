import { defineConfig } from "vite-plus";
import { recommended } from "@effect/tsgo/oxlint-presets";
import effect from "@enfect/oxlint";

export default defineConfig({
  // Lint without fixes, so no type-aware autofix lands unverified.
  staged: {
    "*.{js,ts,css,json,md}": [
      "vp check --fix --no-lint",
      "vp check --no-fmt --no-error-on-unmatched-pattern",
    ],
  },
  fmt: {
    ignorePatterns: ["**/dist/**", "packages/*/docs/**", "**/coverage/**"],
    overrides: [
      {
        files: ["**/*.md"],
        options: {
          proseWrap: "never",
        },
      },
    ],
  },
  lint: {
    // examples/website is outside the workspace until its adapters are on npm.
    ignorePatterns: [
      "**/dist/**",
      "packages/*/docs/**",
      "**/coverage/**",
      "**/node_modules/**",
      "examples/**",
    ],
    extends: [recommended, effect.configs.recommended],
    // oxlint's default plugins plus `import`, `promise`, `vitest` and `jsdoc`.
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "vitest", "jsdoc"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      "eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "eslint/prefer-const": "error",
      // `_tag` is the discriminant of every Effect tagged value and error.
      "eslint/no-underscore-dangle": ["error", { allow: ["_tag"] }],
      // Effect code builds its operations, handlers and layers as closures
      // over their factory's arguments, and the tests build their fixtures
      // inside the `describe` they read as part of.
      "unicorn/consistent-function-scoping": "off",
      "eslint/no-shadow": "error",
      // `@effect/vitest`'s runners are test blocks too.
      "vitest/no-standalone-expect": [
        "error",
        { additionalTestBlockFunctions: ["it.effect", "it.live", "it.layer"] },
      ],
      // The `Buffer` global is typed `any` wherever a consumer loads
      // @cloudflare/workers-types next to @types/node, so every call on it is
      // unchecked there. The library never reaches for it: bytes are `Uint8Array`.
      "eslint/no-restricted-globals": [
        "error",
        {
          name: "Buffer",
          message:
            "The `Buffer` global is typed `any` wherever @cloudflare/workers-types is loaded. Use Uint8Array/DataView.",
        },
      ],
      // Effect's doc tags (docgen reads `@category`) and the Effect language
      // service's directives.
      "jsdoc/check-tag-names": [
        "error",
        { definedTags: ["category", "effect-leakable-service", "effect-expect-leaking"] },
      ],
      // In no enabled category, so raised by name.
      "typescript/no-explicit-any": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/ban-ts-comment": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      // `no-service-constructor-imports` misfires on the kernel's own definition
      // constructors: `Aggregate.make`, `Trait.make`, `Type.make`, `Ontology.make` and `Read.make`
      // build plain declarations (schemas and metadata), not Effect services, so
      // there is no layer to provide instead.
      {
        files: [
          "packages/effect-domain/src/DomainPlatform.ts",
          "packages/effect-domain/src/Identifiers.ts",
          "packages/effect-domain/src/Matches.ts",
          "packages/effect-domain/src/Statement.ts",
          "packages/effect-domain/src/Testing.ts",
        ],
        rules: { "effect/no-service-constructor-imports": "off" },
      },
      {
        files: ["scripts/verify-release-artifact.ts"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-native-fetch": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-node-imports": "off",
          "effect/avoid-process-env": "off",
          "effect/avoid-sync-fs": "off",
          "effect/avoid-try-catch": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/casting-awareness": "off",
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-effect-is": "off",
          "effect/prefer-option-over-null": "off",
          "effect/use-command-executor-service": "off",
          "effect/use-console-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      // The type-level test slot: an expected-error directive IS the assertion
      // there (each paired with its positive control), so the rule that bans
      // suppressions has nothing to protect in these files.
      {
        files: ["**/tests/**/*.types.ts"],
        rules: {
          "effect/avoid-ts-ignore": "off",
        },
      },
      // A test is the entry point where its layer is provided, and
      // `@effect/vitest`, which the pinned Effect marks unstable, is the
      // runner every Effect suite uses.
      {
        files: ["**/tests/**/*.ts"],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // The browser check is the one suite that needs Node itself: it runs
      // the bundled transaction in a `node:vm` sandbox with web globals alone, and
      // its fixtures are those bundles' entry points, where the program runs.
      {
        files: ["packages/effect-domain/tests/browser.test.ts"],
        rules: { "effect/avoid-node-imports": "off" },
      },
      {
        files: [
          "packages/effect-domain/tests/fixtures/browser.ts",
          "packages/effect-domain/tests/fixtures/offline.ts",
        ],
        rules: { "effect/effect-run-in-body": "off" },
      },
      // The Alchemy adapter turns runtime schemas into classes whose types
      // Alchemy computes from literal arguments, so a few assertions restate
      // those types. Each carries a SAFETY comment, which stays required.
      {
        files: ["packages/effect-domain-alchemy/src/**/*.ts"],
        rules: {
          "effect/avoid-any": "off",
          "effect/casting-awareness": "off",
          "effect/no-chained-type-assertions": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      // The platform holds aggregates with their types erased, and stores what
      // Alchemy's kernel hands it as JSON typed `unknown`, reading its own rows
      // back under Alchemy's types, so it restates types where the two meet.
      // Each assertion carries a SAFETY comment, which stays required.
      {
        files: [
          "packages/effect-domain/src/DomainOntology.ts",
          "packages/effect-domain/src/DomainPlatform.ts",
          "packages/effect-domain/src/DomainTrait.ts",
          "packages/effect-domain/src/internal/platform/**/*.ts",
        ],
        rules: {
          "effect/avoid-any": "off",
          "effect/casting-awareness": "off",
          "effect/no-chained-type-assertions": "off",
          "effect/no-unknown-parameters": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      // Alchemy's stories assert committed events with `Story.then(ref, ...events)`,
      // which the promise plugin mistakes for `Promise.then`.
      {
        files: ["packages/effect-domain-alchemy/tests/**/*.ts"],
        rules: {
          "promise/valid-params": "off",
        },
      },
      // Resources that refer to each other are typed by interfaces, which
      // TypeScript resolves lazily; each only names an adapter's type.
      {
        files: ["examples/website/src/Api.ts"],
        rules: { "typescript/no-empty-object-type": "off" },
      },
      // SQL NULL is the driver's wire form for an empty column, so
      // `SqlRepository`'s column type names it; a columns codec maps it to an
      // `Option` (`Schema.OptionFromNullOr`).
      {
        files: ["packages/effect-domain/src/SqlRepository.ts"],
        rules: {
          "effect/prefer-option-over-null": "off",
        },
      },
      // Build/test configs are evaluated by Vite and Vitest in bare Node,
      // before any Effect runtime exists: `process.env` is the only thing
      // that works there.
      {
        files: ["**/vite.config.ts", "**/vitest.config.ts", "vite.package.ts"],
        rules: {
          "effect/avoid-process-env": "off",
        },
      },
    ],
    // Type-aware linting through tsrs (bundled with Vite+, patched by
    // `effect-tsgo patch --tsrs`): `typeAware` turns on the rules that need
    // type information. `typeCheck` stays off: tsrs reports the Effect
    // plugin's warnings (`unstableApiUsage`, `asyncFunction`, ...) as errors,
    // bypassing their configured severity. The `check` tasks (native,
    // Effect-patched tsc) are the type gate and report those diagnostics at
    // their configured severity. Each package's `tsconfig.json` covers `src/`
    // and `tests/`, and the package names resolve through `exports` to `src/`,
    // so no build is needed first.
    options: {
      typeAware: true,
      typeCheck: false,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  run: {
    tasks: {
      // Everything CI runs, in order. `test:integration` needs PostgreSQL
      // (the `PG*` variables, or `DATABASE_URL_TEST`).
      ci: {
        command: [
          "vp check",
          "vp run check",
          "vp run -r build",
          "vp run -r docgen",
          "pnpm audit --audit-level high",
          "vp run -r test:coverage",
          "vp run -r test:integration",
        ],
        cache: false,
      },
      // The Node 24.24.0 CI leg: only what runs on Node, so the Node-independent
      // gates run once (create's docs/testing.md).
      "ci:node": {
        command: "vp run -r test:coverage && vp run -r test:integration && vp run -r build",
        cache: false,
      },
      // Every package's `check` and the dist-consumer declaration check, then
      // alchemy.run.ts, which no package covers; list a new package here.
      check: {
        command: "tsc -p tsconfig.config.json",
        dependsOn: [
          "@thomasfosterau/effect-domain#check",
          "@thomasfosterau/effect-domain-alchemy#check",
          "@effect-domain/dist-consumer#check",
        ],
        cache: false,
      },
      // The change-set audit, run by the pre-commit hook; fallow reads the coverage map.
      "fallow:audit": {
        command: "vp exec fallow audit --base origin/trunk --quiet",
        dependsOn: ["test:coverage"],
        cache: false,
      },
      // alchemy.run.ts, the repository's GitHub settings. Owner-run: it needs
      // an admin GitHub token and the state store's Cloudflare credentials.
      "github:plan": { command: "alchemy plan alchemy.run.ts --stage github", cache: false },
      "github:deploy": { command: "alchemy deploy alchemy.run.ts --stage github", cache: false },
      fallow: {
        command: "vp exec fallow --summary",
        cache: false,
      },
      // Run by .github/workflows/release.yml's `version` job.
      "changeset:version": {
        command: "changeset version && vp fmt && pnpm install --lockfile-only",
        cache: false,
      },
      // The publish job's script: pnpm publishes each public package whose
      // version isn't on npm yet, runs no lifecycle scripts, and does the OIDC
      // trusted-publishing exchange itself; then `changeset git-tag` tags each
      // untagged version for the Changesets action to push. A failed publish
      // stops before tagging, and a re-run publishes only what is missing.
      // List a new package's build here.
      release: {
        command: [
          "vp pm publish -r --access public --no-git-checks -- --ignore-scripts",
          "changeset git-tag",
        ],
        dependsOn: [
          "@thomasfosterau/effect-domain#build",
          "@thomasfosterau/effect-domain-alchemy#build",
        ],
        cache: false,
      },
      "release:tag": {
        command: "changeset git-tag",
        cache: false,
      },
      // What `release` would publish, without publishing or tagging.
      "release:dry-run": {
        command: "vp pm publish -r --access public --dry-run --no-git-checks -- --ignore-scripts",
        dependsOn: [
          "@thomasfosterau/effect-domain#build",
          "@thomasfosterau/effect-domain-alchemy#build",
        ],
        cache: false,
      },
      // One Istanbul map at coverage/coverage-final.json for fallow; thresholds are per package.
      "test:coverage": {
        command: "vp test run --coverage",
        cache: false,
      },
    },
  },
  test: {
    // One entry per package: each package's own vite.config.ts is a vitest
    // project, so the root run and the root coverage map cover them all.
    projects: ["packages/*/vite.config.ts"],
    coverage: {
      provider: "istanbul",
      reporter: ["text-summary", "json-summary", "json"],
      reportsDirectory: "./coverage",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.d.ts"],
    },
  },
});
