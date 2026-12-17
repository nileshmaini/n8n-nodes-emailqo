// Bundle each node and credential into dist/ as CommonJS, with emailqo-sdk
// and zod inlined, so the published package has zero runtime dependencies
// (required for n8n verified community nodes). Only n8n-workflow, which the
// n8n instance provides, stays external. Icons and codex files are copied.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });

const monorepoSdk = existsSync(join(root, "..", "sdk", "src", "index.ts")) ? join(root, "..", "sdk", "src") : null;
// The SDK's own files: its source in the monorepo, or its npm package's dist.
const sdkFile = /[\\/](sdk[\\/]src|emailqo-sdk[\\/]dist)[\\/]/;

const entries = [
  "credentials/EmailQoApi.credentials.ts",
  "nodes/EmailQo/EmailQo.node.ts",
  "nodes/EmailQoTrigger/EmailQoTrigger.node.ts",
];
await build({
  entryPoints: entries.map((e) => join(root, e)),
  outdir: dist,
  outbase: root,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["n8n-workflow"],
  // In the monorepo, bundle the SDK from source; in the public repo it comes from npm.
  alias: monorepoSdk
    ? {
        "emailqo-sdk/mock": join(monorepoSdk, "mock", "index.ts"),
        "emailqo-sdk": join(monorepoSdk, "index.ts"),
      }
    : {},
  // n8n Cloud rejects bundles that touch globalThis, process or timers (n8n's
  // scan-community-package lints the built files). The SDK's runtime module is
  // swapped for an n8n one, and zod's two globalThis slots (a config object and a
  // schema registry, shared between zod copies) get a private object instead.
  plugins: [
    {
      name: "n8n-sdk-runtime",
      setup(b) {
        b.onResolve({ filter: /^\.\/runtime\.js$/ }, (args) =>
          sdkFile.test(args.importer) ? { path: join(root, "nodes", "shared", "sdk-runtime.ts") } : undefined,
        );
      },
    },
  ],
  define: { globalThis: "__emailqoGlobals" },
  inject: [join(root, "scripts", "private-globals.mjs")],
  logLevel: "warning",
});
for (const dir of ["nodes/EmailQo", "nodes/EmailQoTrigger"]) {
  mkdirSync(join(dist, dir), { recursive: true });
  cpSync(join(root, dir), join(dist, dir), { recursive: true, filter: (src) => !src.endsWith(".ts") });
}
console.log("built dist/");
