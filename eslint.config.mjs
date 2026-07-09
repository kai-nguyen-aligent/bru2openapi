import { eslintConfigs } from '@aligent/ts-code-standards';

export default [
  ...eslintConfigs.base,
  {
    ignores: [
      '**/*.js',
      '**/*.mjs',
      'dist/**',
      'node_modules/**',
      'coverage/**',
    ],
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
      },
    },
  },
];
