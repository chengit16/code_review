import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function walkMarkdown(dir, base = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    const rel = base === '' ? entry.name : base + '/' + entry.name;
    if (entry.isDirectory()) {
      out.push(...walkMarkdown(join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push(rel);
    }
  }
  return out.sort();
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseWatchPatterns(markdown) {
  const lines = markdown.split('\n');
  if (lines[0]?.trim() !== '---') return [];
  const end = lines.indexOf('---', 1);
  if (end === -1) return [];
  const header = lines.slice(1, end);

  for (let i = 0; i < header.length; i += 1) {
    const line = header[i] ?? '';
    const match = /^watch:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const rest = (match[1] ?? '').trim();
    if (rest.startsWith('[') && rest.endsWith(']')) {
      return rest.slice(1, -1).split(',').map(stripQuotes).filter(Boolean);
    }
    const items = [];
    for (let j = i + 1; j < header.length; j += 1) {
      const next = header[j] ?? '';
      if (/^[a-zA-Z0-9_-]+:/.test(next.trim())) break;
      const itemMatch = /^\s*-\s+(.+)$/.exec(next);
      if (itemMatch?.[1]) items.push(stripQuotes(itemMatch[1]));
    }
    return items;
  }
  return [];
}

function globToRegExp(glob) {
  const normalized = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  let regex = '^';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? '';
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 2;
        } else {
          regex += '.*';
          i += 1;
        }
      } else {
        regex += '[^/]*';
      }
    } else if (ch === '?') {
      regex += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      regex += '\\' + ch;
    } else {
      regex += ch;
    }
  }
  regex += '$';
  return new RegExp(regex);
}

function getChangedFiles(baseRef) {
  try {
    if (baseRef) {
      const out = execFileSync(
        'git',
        ['diff', '--name-only', `${baseRef}...HEAD`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return out
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    }
    const out = execFileSync('git', ['status', '--porcelain', '-uall'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\n')
      .filter((line) => line.length >= 4)
      .map((line) => {
        const raw = line.slice(3).trim();
        const renamed = raw.includes(' -> ')
          ? (raw.split(' -> ').pop() ?? raw)
          : raw;
        return stripQuotes(renamed);
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

function parseCliArgs(argv) {
  let baseRef;
  let strict = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--strict') {
      strict = true;
    } else if (token === '--base' && argv[i + 1]) {
      baseRef = argv[i + 1];
      i += 1;
    }
  }
  return { baseRef, strict };
}

function main() {
  const { baseRef, strict } = parseCliArgs(process.argv.slice(2));
  const changed = getChangedFiles(baseRef);
  if (changed === null) {
    console.log('check:watch: 非 git 仓库或无有效提交，跳过');
    return;
  }
  if (changed.length === 0) {
    console.log('check:watch: 无变更文件');
    return;
  }

  const conventionsDir = join(process.cwd(), 'docs', 'conventions');
  const docs = walkMarkdown(conventionsDir);
  const changedSet = new Set(changed);
  const hits = [];

  for (const doc of docs) {
    const content = readFileSync(join(conventionsDir, doc), 'utf8');
    const patterns = parseWatchPatterns(content);
    if (patterns.length === 0) continue;
    const matchers = patterns.map(globToRegExp);
    const matchedFiles = changed.filter((file) =>
      matchers.some((re) => re.test(file)),
    );
    if (matchedFiles.length > 0) {
      hits.push({ doc, matchedFiles });
    }
  }

  if (hits.length === 0) {
    console.log('check:watch: 未命中任何规范 watch 路径');
    return;
  }

  console.log('check:watch: 以下规范的 watch 路径命中了本次变更：');
  let unsyncedCount = 0;
  for (const hit of hits) {
    const docPath = `docs/conventions/${hit.doc}`;
    const updated = changedSet.has(docPath);
    if (!updated) unsyncedCount += 1;
    const mark = updated ? '[已同步]' : '[待审查]';
    console.log(`  ${mark} ${docPath} <- ${hit.matchedFiles.join(', ')}`);
  }
  console.log('请对照 rules-update skill 确认上述规范是否需要同步更新。');

  if (strict && unsyncedCount > 0) {
    process.exitCode = 1;
  }
}

main();
