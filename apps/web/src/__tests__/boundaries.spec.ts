import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const KEBAB_FILE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*\.tsx?$/;

function walk(dir: string, base = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'api-client' || entry.name === 'legacy-api-client') {
      continue;
    }
    const rel = base === '' ? entry.name : base + '/' + entry.name;
    if (entry.isDirectory()) files.push(...walk(join(dir, entry.name), rel));
    else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) files.push(rel);
  }
  return files;
}

const files = walk(SRC);

function read(file: string): string {
  return readFileSync(join(SRC, file), 'utf8');
}

function extractImports(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const specs: string[] = [];
  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return specs;
}

function scanDirtyComments(file: string, text: string): string[] {
  const issues: string[] = [];
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      const comment = scanner.getTokenText();
      if (/\$[0-9&`']/.test(comment)) {
        issues.push(`${file}: 注释禁止出现正则/模板替换残留符号 ($1/$& 等)`);
      }
      if (/file:\/\//i.test(comment) || /\[[^\]]+\]\([^)]+\)/.test(comment)) {
        issues.push(`${file}: 注释禁止出现 file:// 或 Markdown 链接`);
      }
      if (
        /(?:^|[\s(（`'"])src\/[a-z0-9_/-]+\.tsx?\b/i.test(comment) ||
        /\/Users\/|[A-Z]:\\/.test(comment)
      ) {
        issues.push(`${file}: 注释禁止硬编码源码或本机路径`);
      }
    }
    token = scanner.scan();
  }
  return issues;
}

function apiLayoutIssues(file: string, text: string): string[] {
  const issues: string[] = [];
  if (/^features\/[^/]+\/api\/hooks\.tsx?$/.test(file)) {
    issues.push('API 查询和变更不使用 hooks.ts');
  }
  if (
    /^features\/[^/]+\/hooks\/[^/]+\.tsx?$/.test(file) &&
    !/^features\/[^/]+\/hooks\/use-[a-z0-9]+(?:-[a-z0-9]+)*\.tsx?$/.test(file)
  ) {
    issues.push('独立辅助 Hook 文件使用 use-<用途>.ts');
  }

  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const featureApi = /^features\/[^/]+\/api\/([^/]+)$/.exec(file);
  if (featureApi) {
    for (const statement of source.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== '@tanstack/react-query' ||
        statement.importClause?.isTypeOnly
      ) {
        continue;
      }
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const specifier of bindings.elements) {
        if (specifier.isTypeOnly) continue;
        const name = (specifier.propertyName ?? specifier.name).text;
        if (
          [
            'useQuery',
            'useSuspenseQuery',
            'useInfiniteQuery',
            'queryOptions',
            'infiniteQueryOptions',
          ].includes(name) &&
          featureApi[1] !== 'queries.ts'
        ) {
          issues.push(`${name} 应放在 api/queries.ts`);
        }
        if (
          ['useMutation', 'mutationOptions'].includes(name) &&
          featureApi[1] !== 'mutations.ts'
        ) {
          issues.push(`${name} 应放在 api/mutations.ts`);
        }
      }
    }
    if (featureApi[1] === 'keys.ts') {
      function checkSymbol(node: ts.Node): void {
        if (
          ts.isCallExpression(node) &&
          ((ts.isIdentifier(node.expression) &&
            node.expression.text === 'Symbol') ||
            (ts.isPropertyAccessExpression(node.expression) &&
              ts.isIdentifier(node.expression.expression) &&
              node.expression.expression.text === 'Symbol'))
        ) {
          issues.push('查询键不得使用 Symbol');
        }
        ts.forEachChild(node, checkSymbol);
      }
      checkSymbol(source);
    }
  }
  return issues;
}

describe('前端边界', () => {
  it('feature API 文件职责和辅助 Hook 命名符合规范', () => {
    const offenders = files.flatMap((file) =>
      apiLayoutIssues(file, read(file)).map((issue) => `${file}: ${issue}`),
    );
    expect(offenders).toEqual([]);
  });

  it('识别命名、查询变更位置和 Symbol 查询键违规', () => {
    const examples = [
      ['features/demo/api/hooks.ts', 'export {}'],
      ['features/demo/hooks/helper.ts', 'export {}'],
      [
        'features/demo/api/mutations.ts',
        "import { useQuery as read } from '@tanstack/react-query'",
      ],
      [
        'features/demo/api/queries.ts',
        "import { useMutation } from '@tanstack/react-query'",
      ],
      ['features/demo/api/keys.ts', "const key = [Symbol('demo')]"],
    ];
    for (const [file, text] of examples) {
      expect(apiLayoutIssues(file as string, text as string), file).not.toEqual(
        [],
      );
    }
    expect(
      apiLayoutIssues(
        'features/demo/api/queries.ts',
        "import { useQuery } from '@tanstack/react-query'",
      ),
    ).toEqual([]);
  });

  it('features 之间不相互 import（含 @/features 与相对路径）', () => {
    const offenders: string[] = [];
    for (const file of files.filter((item) => item.startsWith('features/'))) {
      const feature = file.split('/')[1];
      const dir = dirname(file);
      for (const spec of extractImports(file, read(file))) {
        if (spec.startsWith('@/features/')) {
          const target = spec.slice('@/features/'.length).split('/')[0];
          if (target !== feature) {
            offenders.push(`[ARC-2] ${file} -> ${spec}（禁止跨 feature 引用）`);
          }
        } else if (spec.startsWith('.')) {
          const resolved = posix.normalize(posix.join(dir, spec));
          if (resolved.startsWith('features/')) {
            const target = resolved.split('/')[1];
            if (target !== feature) {
              offenders.push(
                `[ARC-2] ${file} -> ${resolved}（禁止相对路径跨 feature 引用）`,
              );
            }
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('业务代码只从生成客户端根出口导入，不直连 *.gen', () => {
    const offenders: string[] = [];
    for (const file of files.filter(
      (item) => item !== 'lib/api.ts' && item !== 'lib/legacy-api.ts',
    )) {
      for (const spec of extractImports(file, read(file))) {
        if (spec.includes('api-client/')) {
          offenders.push(
            `[API-1] ${file} -> ${spec}（请从根出口导入，禁止直连生成子路径）`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('page 与 layout 不声明 use client（错误边界除外）', () => {
    // error.tsx / global-error.tsx 按 Next 约定必须是客户端组件
    const isErrorBoundary = (file: string): boolean =>
      basename(file) === 'error.tsx' || file === 'app/global-error.tsx';
    const offenders = files
      .filter((file) => file.startsWith('app/'))
      .filter((file) => !isErrorBoundary(file))
      .filter((file) => read(file).includes("'use client'"));
    expect(offenders).toEqual([]);
  });

  it('除封装层与生成产物外不手写 fetch', () => {
    const offenders = files
      .filter((file) => file !== 'lib/api.ts' && file !== 'lib/legacy-api.ts')
      .filter((file) => /\bfetch\(/.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it('源码文件名统一使用 kebab-case', () => {
    const offenders = files
      .filter((file) => !KEBAB_FILE.test(basename(file)))
      .map((file) => `[NAME-1] ${file} 文件名必须为 kebab-case`);
    expect(offenders).toEqual([]);
  });

  it('业务源码注释不含脏符号与硬编码路径', () => {
    const offenders = files
      .filter((file) => !/\.spec\.tsx?$/.test(file))
      .flatMap((file) => scanDirtyComments(file, read(file)));
    expect(offenders).toEqual([]);
  });

  it('生成产物不入 git', () => {
    let dir = process.cwd();
    for (;;) {
      const candidate = join(dir, '.gitignore');
      if (existsSync(candidate)) {
        const gitignore = readFileSync(candidate, 'utf8');
        expect(gitignore).toContain('api-client');
        expect(gitignore).toContain('legacy-api-client');
        return;
      }
      const parent = dirname(dir);
      if (parent === dir) throw new Error('未找到 .gitignore');
      dir = parent;
    }
  });

  it('新前端禁止引入 antd 或 @ant-design/*（UI-4）', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of extractImports(file, read(file))) {
        if (
          spec === 'antd' ||
          spec.startsWith('antd/') ||
          spec.startsWith('@ant-design/')
        ) {
          offenders.push(
            `[UI-4] ${file} -> ${spec}（新前端禁止引入 Ant Design）`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
