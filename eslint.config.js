import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['prototype/**', '**/dist/**', '.work/**'] },
  {
    files: ['packages/**/*.ts', 'apps/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
  },
  {
    files: ['packages/core/src/**/*.ts'],
    rules: {
      // The rules run in both clients and servers and currently have no dependencies.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.{1,2}/)|prototype/',
              message: 'Keep core imports local to the rules package.',
            },
          ],
        },
      ],
    },
  },
);
