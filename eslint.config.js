import js from "@eslint/js";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import globals from "globals";
import tseslint from "typescript-eslint";

const base = tseslint.configs.recommended.find(
  (config) => config.name === "typescript-eslint/base",
);
const eslintRecommended = tseslint.configs.recommended.find(
  (config) => config.name === "typescript-eslint/eslint-recommended",
);
const recommended = tseslint.configs.recommended.find(
  (config) => config.name === "typescript-eslint/recommended",
);

const comments = {
  plugins: {
    "@eslint-community/eslint-comments": eslintComments,
  },
  rules: {
    "@eslint-community/eslint-comments/require-description": "error",
  },
};

export default [
  {
    ignores: [
      "**/node_modules/**",
      "dist/**",
      "verification-artifacts/**",
      ".cursor/skills/verify-team-dashboard/package-lock.json",
    ],
  },
  {
    files: ["src/**/*.ts"],
    languageOptions: base.languageOptions,
    plugins: {
      ...base.plugins,
      ...comments.plugins,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...eslintRecommended.rules,
      ...recommended.rules,
      ...comments.rules,
    },
  },
  {
    files: [
      "vite.config.ts",
      "eslint.config.js",
      ".cursor/skills/verify-team-dashboard/**/*.mjs",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    ...comments,
    rules: {
      ...js.configs.recommended.rules,
      ...comments.rules,
    },
  },
];
