import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default tseslint.config(
    {
        ignores: [
            '**/dist/**',
            'apps/api/generated/prisma/**',
            'packages/framer-motion/**',
            'packages/motion-dom/**',
            'packages/motion-utils/**',
            'packages/tslib/**'
        ]
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['apps/api/**/*.cjs'],
        languageOptions: { globals: globals.node },
        rules: { '@typescript-eslint/no-require-imports': 'off' }
    },
    {
        files: ['apps/web/test/*.mjs'],
        languageOptions: { globals: globals.node }
    },
    {
        files: ['**/*.{ts,tsx}'],
        languageOptions: { globals: globals.browser },
        plugins: { 'react-hooks': reactHooks },
        rules: reactHooks.configs.recommended.rules
    }
)
