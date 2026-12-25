import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { build } from "esbuild";

// Stamped once per build so the extension can log which build produced a log file.
const buildTime = new Date().toISOString();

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
  define: {
    "import.meta.url": "__nexaImportMetaUrl",
    __NEXA_BUILD_TIME__: JSON.stringify(buildTime),
  },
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

// Load the bundle with a stub `vscode` module so load-time failures (which
// unit tests on ESM source cannot see) fail the build instead of activation.
const smoke = `
const Module = require("node:module");
const load = Module._load;
const stub = new Proxy(function () {}, { get: () => stub, apply: () => stub, construct: () => stub });
Module._load = function (request, ...rest) {
  return request === "vscode" ? stub : load.call(this, request, ...rest);
};
const extension = require(${JSON.stringify(resolve("dist/extension.cjs"))});
if (typeof extension.activate !== "function") throw new Error("bundle does not export activate()");
`;
const result = spawnSync(process.execPath, ["-e", smoke], {
  encoding: "utf8",
});
if (result.status !== 0) {
  process.stderr.write(`Extension bundle failed to load:\n${result.stderr}\n`);
  process.exit(1);
}
process.stdout.write("Extension bundle load check passed.\n");
