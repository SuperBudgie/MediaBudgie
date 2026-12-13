import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  {
    files: ["agents/**/*.ts", "packages/**/*.ts", "tests/**/*.ts"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      curly: ["error", "all"],
    },
  },
  {
    // These expressions deliberately detect invalid filename control characters.
    files: [
      "packages/core/src/filename.ts",
      "packages/core/src/filesystem.ts",
      "packages/core/src/references.ts",
    ],
    rules: { "no-control-regex": "off" },
  },
);
