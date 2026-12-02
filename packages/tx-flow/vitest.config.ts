import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    clearMocks: true,
    projects: [
      {
        extends: true,
        test: {
          exclude: [...configDefaults.exclude, "test/e2e/**"],
          name: "unit",
          typecheck: { enabled: true, tsconfig: "test/tsconfig.json" },
        },
      },
      {
        extends: true,
        test: {
          include: ["test/e2e/**/*.test.ts"],
          name: "e2e",
        },
      },
    ],
  },
});
