import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');

function walk(dir: string, base = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === '' ? entry.name : base + '/' + entry.name;
    if (entry.isDirectory()) files.push(...walk(join(dir, entry.name), rel));
    else if (entry.isFile() && entry.name.endsWith('.controller.ts'))
      files.push(rel);
  }
  return files;
}

describe('路由契约', () => {
  it('业务路由统一挂在 /api/v1 下', () => {
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    const setup = readFileSync(join(SRC, 'app.setup.ts'), 'utf8');
    expect(main).toContain('setupApp(app)');
    expect(setup).toContain("setGlobalPrefix('api/v1'");
  });

  it('每个 controller 都有 @Controller 装饰器', () => {
    const controllers = walk(SRC);
    expect(controllers.length).toBeGreaterThan(0);
    for (const file of controllers) {
      const text = readFileSync(join(SRC, file), 'utf8');
      expect(text, file).toMatch(/@Controller\(/);
    }
  });

  it('健康探针豁免前缀', () => {
    const setup = readFileSync(join(SRC, 'app.setup.ts'), 'utf8');
    expect(setup).toContain("path: 'healthz'");
    expect(setup).toContain("path: 'readyz'");
  });
});
