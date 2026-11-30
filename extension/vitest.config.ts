import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The strategy + alert core is shared with the web app and lives in frontend/src/lib/trend-core.
export default defineConfig({
  resolve: {
    alias: { "@trend/core": fileURLToPath(new URL("../frontend/src/lib/trend-core", import.meta.url)) },
  },
});
