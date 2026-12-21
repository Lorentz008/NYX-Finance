import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@nyx/shared-types": path.resolve(__dirname, "./packages/shared-types/src/index.ts"),
      "@nyx/financial-core": path.resolve(__dirname, "./packages/financial-core/src/index.ts"),
      "@nyx/validation": path.resolve(__dirname, "./packages/validation/src/index.ts"),
      "@nyx/api-client": path.resolve(__dirname, "./packages/api-client/src/index.ts"),
    },
  },
});
