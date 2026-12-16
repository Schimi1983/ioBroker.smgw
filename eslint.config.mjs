// ioBroker eslint template configuration file for js and ts files
// Please note that esm or react based modules need additional modules loaded.
import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        // specify files to exclude from linting here
        ignores: [
            '.dev-server/',
            '.vscode/',
            '*.test.js',
            'test/**/*.js',
            '*.config.mjs',
            'build',
            'dist',
            'admin/words.js',
            'admin/admin.d.ts',
            'admin/blockly.js',
            '**/adapter-config.d.ts',
            'widgets/**/*.js',
        ],
    },
    {
        // Self-explanatory fields of data interfaces don't need a JSDoc block each; non-obvious ones have one.
        files: ['src/**/*.ts'],
        rules: {
            'jsdoc/require-jsdoc': [
                'warn',
                {
                    publicOnly: false,
                    require: { FunctionDeclaration: true, MethodDefinition: true, ClassDeclaration: true },
                    contexts: ['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration'],
                },
            ],
        },
    },
];
