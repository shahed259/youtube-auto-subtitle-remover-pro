import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const noNetwork =
  'Network access is forbidden in this build. See docs/SECURITY.md (no egress, no private endpoints).';

export default tseslint.config(
  {
    ignores: ['dist', 'test-dist', 'coverage', 'node_modules', 'test-results', 'playwright-report'],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.webextensions },
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.js'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { varsIgnorePattern: '^_', argsIgnorePattern: '^_' },
      ],
      'no-console': 'error',
      eqeqeq: 'error',
    },
  },
  {
    // Enforces the security invariants in docs/SECURITY.md for everything that ships.
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: noNetwork,
        })),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'globalThis', property: 'fetch', message: noNetwork },
        { object: 'window', property: 'fetch', message: noNetwork },
        { object: 'navigator', property: 'sendBeacon', message: noNetwork },
        { object: 'document', property: 'cookie', message: 'Cookies must never be read.' },
        { object: 'chrome', property: 'cookies', message: 'Cookies must never be read.' },
        { object: 'chrome', property: 'identity', message: 'No OAuth before Phase 5 approval.' },
        { object: 'chrome', property: 'scripting', message: 'No dynamic script injection.' },
        { object: 'chrome', property: 'debugger', message: 'No debugger attachment.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[object.property.name='permissions'][property.name!='contains']",
          message: 'Access is never requested or changed, only checked.',
        },
      ],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: ['scripts/**/*.ts', 'tests/perf/**/*.ts'],
    rules: { 'no-console': 'off' },
    languageOptions: { globals: globals.node },
  },
  { files: ['eslint.config.js'], ...tseslint.configs.disableTypeChecked },
);
