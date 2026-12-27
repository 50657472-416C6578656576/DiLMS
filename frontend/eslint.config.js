import path from 'node:path';
import ts from 'typescript-eslint';

const boundaries = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const source = path.relative(process.cwd(), context.filename);
    function inspect(node) {
      if (!node || typeof node.value !== 'string' || !node.value.startsWith('.')) return;
      const target = path.normalize(path.join(path.dirname(source), node.value));
      const [, from, feature] = source.split(path.sep);
      const [, to, name, internal] = target.split(path.sep);
      if (
        (from === 'shared' && to !== 'shared') ||
        (from === 'features' && to !== 'shared' && (to !== 'features' || feature !== name)) ||
        (from === 'app' && to === 'features' && internal)
      ) {
        context.report({
          node,
          message: 'Нарушена граница модуля. Объединяйте модули в app через публичные index.ts.',
        });
      }
    }
    return {
      ImportDeclaration(node) {
        inspect(node.source);
      },
      ExportNamedDeclaration(node) {
        inspect(node.source);
      },
      ExportAllDeclaration(node) {
        inspect(node.source);
      },
      ImportExpression(node) {
        inspect(node.source);
      },
    };
  },
};

export default [
  { ignores: ['src/shared/api/generated/**', 'dist/**', 'test-results/**'] },
  ...ts.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { project: { rules: { boundaries } } },
    rules: { 'project/boundaries': 'error', '@typescript-eslint/consistent-type-imports': 'error' },
  },
];
