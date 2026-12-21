import js from "@eslint/js";
import globals from "globals";
import { defineConfig } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import node from "eslint-plugin-n";
import tseslint from "typescript-eslint";

export default defineConfig([
  {
    ignores: ['dist/', 'coverage/', 'node_modules/'],
  },
  {
    files: ["**/*.js"],
    plugins: { js },
    extends: ["js/recommended"],
    languageOptions: { globals: globals.node, sourceType: 'module' },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.base],
    languageOptions: {
      globals: globals.node,
      sourceType: 'module',
      parser: tseslint.parser,
    },
  },
  {
    plugins: { n: node },
    extends: [node.configs["flat/recommended"]],
    rules: {
      'n/no-unsupported-features/node-builtins': ['error', {
        allowExperimental: true,
        ignores: ['import.meta.dirname'],
      }],
      'n/prefer-node-protocol': 'error',
    }
  },
  {
    files: ["scripts/**/*.js"],
    rules: {
      'n/no-unsupported-features/node-builtins': 'off',
      'n/no-missing-import': 'off',
    }
  },
  {
    files: ["tests/**/*.{js,ts}"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.vitest,
      },
    },
  },
  prettier
]);
