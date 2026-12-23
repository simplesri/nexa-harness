import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vscode", "node:*"],
  sourcemap: true,
  packages: "bundle",
  // Bundled ESM dependencies (e.g. NexaCommons resources) evaluate
  // `new URL(..., import.meta.url)` at load; CJS output leaves it undefined.
  banner: {
    js: 'const __nexaImportMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  define: { "import.meta.url": "__nexaImportMetaUrl" },
};

await Promise.all([
  build({
    ...common,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.cjs",
  }),
  // The observability database runs in its own worker so SQLite I/O never
  // blocks the extension host.
  build({
    ...common,
    entryPoints: ["src/observabilityWorker.ts"],
    outfile: "dist/observability-worker.cjs",
  }),
]);
