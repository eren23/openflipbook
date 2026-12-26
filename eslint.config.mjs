import js from "@eslint/js";
import tseslint from "typescript-eslint";
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";
import { LEGACY_COMPLEXITY_FILES } from "./eslint.complexity-ratchet.mjs";

const COMPLEXITY_RULES = {
  complexity: ["error", { max: 10 }],
  "max-depth": ["error", 3],
  "sonarjs/cognitive-complexity": ["error", 15],
  "sonarjs/no-duplicated-branches": "error",
  "sonarjs/no-collapsible-if": "error",
  "sonarjs/no-dead-store": "error",
  "sonarjs/no-redundant-jump": "error",
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.next-*/**",
      "**/dist/**",
      "**/build/**",
      "**/.venv/**",
      "**/coverage/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "apps/web/next-env.d.ts",
      "apps/web/public/**",
      "scripts/perfbudget/report.json",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "react-hooks": reactHooks,
      sonarjs,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...COMPLEXITY_RULES,
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": [
        "warn",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      eqeqeq: ["error", "smart"],
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "@next/next": nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      // App Router only; the Pages-Router rule emits a noisy stderr line.
      "@next/next/no-html-link-for-pages": "off",
    },
  },
  {
    files: ["**/*.test.{ts,tsx,mjs,mts}", "apps/web/e2e/**/*.ts"],
    rules: {
      complexity: "off",
      "max-depth": "off",
      "sonarjs/cognitive-complexity": "off",
      "sonarjs/no-duplicated-branches": "off",
      "sonarjs/no-dead-store": "off",
    },
  },
  {
    // The walk page: a 3D program without a framework. It uses short expression
    // statements (`a ? b() : c()`), and functions of one kind share one list of arguments.
    files: ["apps/web/city-engine/**/*.{js,mjs}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-expressions": "off",
      "@typescript-eslint/no-unused-vars": ["error", { args: "none" }],
    },
  },
  {
    files: LEGACY_COMPLEXITY_FILES,
    rules: {
      complexity: "off",
      "max-depth": "off",
      "sonarjs/cognitive-complexity": "off",
    },
  },
  {
    files: ["scripts/**/*.{ts,mjs}", "apps/*/scripts/**/*.mjs", "**/*.config.{js,mjs,cjs,ts}"],
    // Recorders drive a browser, so page.evaluate bodies use DOM globals.
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      "no-console": "off",
      complexity: "off",
      "max-depth": "off",
      "sonarjs/cognitive-complexity": "off",
    },
  },
);
