import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vscode", "node:*"],
  sourcemap: true,
  packages: "bundle",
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
