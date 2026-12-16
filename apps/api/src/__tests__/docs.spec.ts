import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 单包模式 docs 在项目根；workspace 模式在仓库根，向上查找。 */
function findDocs(): string {
  let dir = process.cwd();
  for (;;) {
    const candidate = join(dir, 'docs', 'conventions');
    if (existsSync(candidate)) return join(dir, 'docs');
    const parent = dirname(dir);
    if (parent === dir) throw new Error('未找到 docs/conventions');
    dir = parent;
  }
}

function walkMarkdown(dir: string, base = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    const rel = base === '' ? entry.name : base + '/' + entry.name;
    if (entry.isDirectory()) {
      files.push(...walkMarkdown(join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(rel);
    }
  }
  return files.sort();
}

const DOCS = findDocs();
const CONVENTIONS = join(DOCS, 'conventions');
const files = walkMarkdown(CONVENTIONS);

const COMMON_BASE = [
  'common/01-workflow.md',
  'common/02-style.md',
  'common/03-security.md',
  'common/04-operations.md',
];
const API_DOCS = [
  'api/01-architecture.md',
  'api/02-contracts.md',
  'api/03-data.md',
  'api/04-testing.md',
  'api/05-runtime.md',
  'api/06-errors-and-observability.md',
];
const WEB_DOCS = [
  'web/01-architecture.md',
  'web/02-contracts.md',
  'web/03-ui-and-a11y.md',
  'web/04-testing.md',
  'web/05-runtime.md',
  'web/06-components-and-forms.md',
];

function expectedFiles(): string[] {
  const hasApi = files.some((f) => f.startsWith('api/'));
  const hasWeb = files.some((f) => f.startsWith('web/'));
  const expected = [...COMMON_BASE];
  if (hasApi && hasWeb) expected.push('common/05-workspace.md');
  if (hasApi) expected.push(...API_DOCS);
  if (hasWeb) expected.push(...WEB_DOCS);
  return expected.sort();
}

function read(name: string): string {
  return readFileSync(join(CONVENTIONS, name), 'utf8');
}

function frontMatter(text: string): string {
  const lines = text.split('\n');
  const end = lines.indexOf('---', 1);
  return end === -1 ? '' : lines.slice(1, end).join('\n');
}

describe('文档结构', () => {
  it('conventions 篇数与组合结构完整', () => {
    expect(files).toEqual(expectedFiles());
  });

  it('每篇都有完整的 front-matter（含 watch）', () => {
    for (const file of files) {
      const header = frontMatter(read(file));
      for (const key of [
        'layer:',
        'temporal:',
        'expires:',
        'watch:',
        'scope:',
        'rules:',
      ]) {
        expect(header, file + ' 缺少 ' + key).toContain(key);
      }
    }
  });

  it('每篇不超过 120 行上限', () => {
    for (const file of files) {
      const count = read(file).split('\n').length;
      expect(count, file).toBeLessThanOrEqual(120);
    }
  });

  it('规则编号全局唯一', () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const file of files) {
      for (const match of read(file).matchAll(
        /^- \*\*([A-Z]{2,5}-\d+)\*\*/gm,
      )) {
        const id = match[1] as string;
        if (seen.has(id)) duplicates.push(id);
        seen.add(id);
      }
    }
    expect(duplicates).toEqual([]);
    expect(seen.size).toBeGreaterThan(0);
  });

  it('每条规则都在 common/04-operations.md 的映射表里', () => {
    const operations = read('common/04-operations.md');
    const missing: string[] = [];
    for (const file of files) {
      for (const match of read(file).matchAll(
        /^- \*\*([A-Z]{2,5}-\d+)\*\*/gm,
      )) {
        const id = match[1] as string;
        if (!operations.includes(id)) missing.push(`${file}:${id}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('规范里不出现弱约束词', () => {
    for (const file of files) {
      const body = read(file).replace(/- \*\*DOC-2\*\*.*$/gm, '');
      expect(body, file).not.toMatch(/建议|尽量|最好|酌情/);
    }
  });

  it('watch 路径不使用损坏通配符或硬编码 apps 前缀', () => {
    for (const file of files) {
      const watchLine = frontMatter(read(file))
        .split('\n')
        .find((line) => line.trim().startsWith('watch:'));
      expect(watchLine, file + ' 缺少 watch').toBeDefined();
      expect(watchLine, file + ' 禁止 **tests**').not.toContain('**tests**');
      if (
        file !== 'common/04-operations.md' &&
        file !== 'common/05-workspace.md'
      ) {
        expect(watchLine, file + ' 不得硬编码 apps/api/').not.toContain(
          'apps/api/',
        );
        expect(watchLine, file + ' 不得硬编码 apps/web/').not.toContain(
          'apps/web/',
        );
      }
    }
  });

  it('docs/prd 治理骨架完整且业务 PRD 含 status', () => {
    const prdDir = join(DOCS, 'prd');
    expect(existsSync(join(prdDir, 'README.md'))).toBe(true);
    expect(existsSync(join(prdDir, '_TEMPLATE.md'))).toBe(true);
    for (const file of walkMarkdown(prdDir)) {
      if (file === 'README.md') continue;
      const header = frontMatter(readFileSync(join(prdDir, file), 'utf8'));
      expect(header, 'prd/' + file + ' 缺少 status:').toContain('status:');
    }
  });

  it('AGENTS.md 存在、不超过 60 行且引用路径有效', () => {
    const repoRoot = dirname(DOCS);
    const agentsFile = join(repoRoot, 'AGENTS.md');
    expect(existsSync(agentsFile)).toBe(true);
    const content = readFileSync(agentsFile, 'utf8');
    expect(content.split('\n').length).toBeLessThanOrEqual(60);
    for (const match of content.matchAll(/`(docs\/[^`\s{}*]+)`/g)) {
      const rel = match[1] as string;
      expect(existsSync(join(repoRoot, rel)), 'AGENTS.md 断链: ' + rel).toBe(
        true,
      );
    }
  });
});
