import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/lib/**", "src/app/api/**"],
      thresholds: {
        // Ratchet: locked at the 2027-01 baseline (63/54/78); raise as coverage grows.
        lines: 60,
        functions: 75,
        statements: 60,
        branches: 50,
      },
    },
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
