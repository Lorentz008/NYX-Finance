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
        // Ratchet: locked at the 2027-01 baseline; raise as coverage grows.
        // vitest 4 counts v8 functions lower than vitest 3 (same code: 77.65 -> 68.8).
        lines: 60,
        functions: 65,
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
