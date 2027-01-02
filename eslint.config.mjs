import eslint from '@eslint/js';
import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    // NOTE: tests/shell and scripts/systemd-test hold plain-JS test tooling that is never shipped
    // (docs/architecture.md sections 13.2 and 13.4).
    {
        ignores: [
            'dist/',
            'node_modules/',
            '*.config.mjs',
            'tests/shell/',
            'scripts/systemd-test/',
            '.claude/',
        ],
    },
    eslint.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    comments.recommended,
    {
        languageOptions: {
            parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
        },
        linterOptions: { reportUnusedDisableDirectives: 'error' },
        rules: {
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/switch-exhaustiveness-check': 'error',
            '@typescript-eslint/ban-ts-comment': [
                'error',
                {
                    'ts-ignore': true,
                    'ts-nocheck': true,
                    'ts-check': false,
                    'ts-expect-error': 'allow-with-description',
                    minimumDescriptionLength: 10,
                },
            ],
            '@eslint-community/eslint-comments/require-description': 'error',
            '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
            // NOTE: a max-lines exception covers a whole file (#98); the description is still required.
            '@eslint-community/eslint-comments/disable-enable-pair': [
                'error',
                { allowWholeFile: true },
            ],
        },
    },
    {
        // NOTE: the 2026-12-19 audit (#98) set these from the measured code: median complexity 1,
        // nesting at most 3. No specification governs the numbers: our own design.
        files: ['src/**/*.ts'],
        rules: {
            complexity: ['error', 12],
            'max-depth': ['error', 3],
            'max-params': ['error', 4],
            'max-lines-per-function': [
                'error',
                { max: 60, skipBlankLines: true, skipComments: true },
            ],
            'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
        },
    },
    {
        // NOTE: docs/architecture.md section 4.7: a name the shell lacks stops a static import,
        // and with it all of Kompas, so these are looked up where they are used.
        files: ['src/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        'ImportDeclaration[source.value=/^resource:.*(dateUtils|screenshot).js$/] > ImportSpecifier',
                    message: 'Import the module as a namespace and look the name up.',
                },
            ],
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '^gi://(GnomeDesktop|Soup|Tsparql)',
                            allowTypeImports: true,
                            message: 'Load this library with import() where it is used.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // NOTE: .claude/rules/testing.md keeps src/lib free of GNOME imports so Vitest can load it.
        files: ['src/lib/**/*.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            // NOTE: a gitignore-style `*` stops at `/`, so it misses resource:///org/...
                            regex: '^(gi|resource)://',
                            message:
                                'src/lib is pure TypeScript that Vitest loads; GNOME imports belong outside it.',
                        },
                    ],
                },
            ],
        },
    },
);
