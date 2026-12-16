import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const KEBAB_FILE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*\.ts$/;

function walk(dir: string, base = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'generated') continue;
    const rel = base === '' ? entry.name : base + '/' + entry.name;
    if (entry.isDirectory()) files.push(...walk(join(dir, entry.name), rel));
    else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(rel);
  }
  return files;
}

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

function resolveInternalSpec(dir: string, spec: string): string | null {
  if (spec.startsWith('@/')) return posix.normalize(spec.slice(2));
  if (spec.startsWith('.')) return posix.normalize(posix.join(dir, spec));
  return null;
}

const files = walk(SRC);

describe('架构约束', () => {
  it('domain 不依赖框架与 ORM', () => {
    const offenders: string[] = [];
    for (const file of files.filter((item) => item.includes('/domain/'))) {
      for (const spec of extractImports(file, read(file))) {
        if (spec.startsWith('@nestjs/') || spec.startsWith('@prisma/')) {
          offenders.push(
            `[ARC-2] ${file} -> ${spec}（domain 禁止依赖框架与 ORM）`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('application 不依赖 infrastructure、dto、pipeline', () => {
    const offenders: string[] = [];
    for (const file of files.filter((item) => item.includes('/application/'))) {
      for (const spec of extractImports(file, read(file))) {
        if (
          (spec.startsWith('.') || spec.startsWith('@/')) &&
          /infrastructure|dto|pipeline/.test(spec)
        ) {
          offenders.push(
            `[ARC-3] ${file} -> ${spec}（application 不得依赖接入或基础设施层）`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('controller 不依赖 infrastructure', () => {
    const offenders: string[] = [];
    for (const file of files.filter((item) =>
      item.endsWith('.controller.ts'),
    )) {
      for (const spec of extractImports(file, read(file))) {
        if (
          (spec.startsWith('.') || spec.startsWith('@/')) &&
          spec.includes('infrastructure')
        ) {
          offenders.push(
            `[ARC-3] ${file} -> ${spec}（controller 禁止直接依赖 infrastructure）`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('模块间禁止直接引用对方内部层（ARC-1）', () => {
    const offenders: string[] = [];
    for (const file of files.filter((item) => item.startsWith('modules/'))) {
      const currentModule = file.split('/')[1];
      const dir = dirname(file);
      for (const spec of extractImports(file, read(file))) {
        const resolved = resolveInternalSpec(dir, spec);
        if (!resolved?.startsWith('modules/')) continue;
        const targetModule = resolved.split('/')[1];
        if (targetModule === currentModule) continue;
        if (/\/(domain|infrastructure|dto)\//.test(resolved)) {
          offenders.push(
            `[ARC-1] ${file} 禁止跨模块直接引用 ${resolved}，请改用对方模块导出的 service`,
          );
        }
      }
    }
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
      .filter((file) => !file.endsWith('.spec.ts'))
      .flatMap((file) => scanDirtyComments(file, read(file)));
    expect(offenders).toEqual([]);
  });

  it('Prisma 适配器与种子脚本显式绑定隔离 schema（DAT-6）', () => {
    const service = read('platform/prisma/prisma.service.ts');
    const seed = readFileSync(join(process.cwd(), 'prisma', 'seed.ts'), 'utf8');
    const envExample = readFileSync(
      join(process.cwd(), '.env.example'),
      'utf8',
    );
    expect(service).toContain('schema: env.DATABASE_SCHEMA');
    expect(seed).toContain('{ schema }');
    expect(envExample).toMatch(/^DATABASE_SCHEMA=v2$/m);
  });
});
