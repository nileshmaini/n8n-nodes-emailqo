import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      { find: "emailqo-sdk/mock", replacement: fileURLToPath(new URL("../sdk/src/mock/index.ts", import.meta.url)) },
      { find: "emailqo-sdk", replacement: fileURLToPath(new URL("../sdk/src/index.ts", import.meta.url)) },
    ],
  },
});
