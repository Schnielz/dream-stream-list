import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.angular/**',
      '.scratch/**',
      '.t/**',
      '.agents/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: [
          'apps/api/tsconfig.json',
          'apps/web/tsconfig.app.json',
          'apps/web/tsconfig.spec.json',
          'packages/contracts/tsconfig.json',
          'packages/contracts/tsconfig.test.json',
          'packages/mcp-server/tsconfig.test.json',
          'tsconfig.tools.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    // #191: contract examples stay out of the web bundle.
    files: ['apps/web/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@dream-stream/contracts/examples',
              message: 'Contract examples are test/server-only (#191).',
            },
          ],
        },
      ],
    },
  },
  {
    // #197: blocked storage must not break the app; only safe-storage.ts
    // touches localStorage (specs may use it to prepare and check state).
    files: ['apps/web/src/**/*.ts'],
    ignores: ['apps/web/src/**/*.spec.ts', 'apps/web/src/app/safe-storage.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Use safeStorage from ./safe-storage (#197).',
        },
        {
          name: 'confirm',
          message: 'Use ConfirmDialog from ./confirm-dialog (#298).',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message: 'Use safeStorage from ./safe-storage (#197).',
        },
        {
          object: 'globalThis',
          property: 'localStorage',
          message: 'Use safeStorage from ./safe-storage (#197).',
        },
        {
          object: 'window',
          property: 'confirm',
          message: 'Use ConfirmDialog from ./confirm-dialog (#298).',
        },
        {
          object: 'globalThis',
          property: 'confirm',
          message: 'Use ConfirmDialog from ./confirm-dialog (#298).',
        },
      ],
    },
  },
  {
    // The wrapper runs in a service worker, before Angular's ngsw worker.
    files: ['apps/web/public/sw.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        Response: 'readonly',
        indexedDB: 'readonly',
        File: 'readonly',
        crypto: 'readonly',
        importScripts: 'readonly',
      },
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
