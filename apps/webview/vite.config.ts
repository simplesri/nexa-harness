import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const extensionVersion = (
  JSON.parse(
    readFileSync(
      new URL("../vscode-extension/package.json", import.meta.url),
      "utf8",
    ),
  ) as { version: string }
).version;
const buildTime = new Date();
// Extension version plus a sortable UTC stamp, e.g. 0.2.0.202612221630.
const buildNumber = `${extensionVersion}.${buildTime
  .toISOString()
  .slice(0, 16)
  .replace(/[-T:]/gu, "")}`;

export default defineConfig({
  base: "./",
  define: {
    __NEXA_BUILD_NUMBER__: JSON.stringify(buildNumber),
    __NEXA_BUILD_TIME__: JSON.stringify(buildTime.toISOString()),
  },
  resolve: {
    alias: {
      "@nexa-harness/runtime/protocol": fileURLToPath(
        new URL("../../packages/runtime/src/protocol.ts", import.meta.url),
      ),
    },
  },
  build: {
    outDir: "../vscode-extension/media",
    emptyOutDir: false,
    rollupOptions: {
      output: {
        entryFileNames: "app.js",
        assetFileNames: "app[extname]",
      },
    },
  },
  // Playwright owns e2e/*.spec.ts; Vitest runs only unit tests beside source.
  test: { include: ["src/**/*.test.ts"] },
});
