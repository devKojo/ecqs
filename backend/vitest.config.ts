import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@modules": path.resolve(__dirname, "src/modules"),
      "@queues": path.resolve(__dirname, "src/queues"),
      "@infra": path.resolve(__dirname, "src/infrastructure"),
      "@shared": path.resolve(__dirname, "src/shared"),
    },
  },
});
