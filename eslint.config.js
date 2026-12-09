import js from "@eslint/js";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import tseslint from "typescript-eslint";

const base = tseslint.configs.recommended.find(
  (config) => config.name === "typescript-eslint/base",
);

const rules = {
  ...js.configs.recommended.rules,
  ...tseslint.configs.recommended.reduce(
    (merged, config) => Object.assign(merged, config.rules),
    {},
  ),
  "@eslint-community/eslint-comments/require-description": "error",
};

const fileSet = {
  languageOptions: base.languageOptions,
  plugins: {
    ...base.plugins,
    "@eslint-community/eslint-comments": eslintComments,
  },
  rules,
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
    files: ["src/**/*.ts", "vite.config.ts", "eslint.config.js"],
    ...fileSet,
  },
  {
    files: [".cursor/skills/verify-team-dashboard/**/*.mjs"],
    ...fileSet,
  },
];
