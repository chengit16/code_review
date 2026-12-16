import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('.env.example 一致性', () => {
  it('envSchema 中声明的变量全部在 .env.example 中有登记', async () => {
    process.env.DATABASE_URL ??=
      'postgresql://placeholder:placeholder@localhost:5432/placeholder';
    const { envSchema } = await import('../config/env');
    const example = readFileSync(join(process.cwd(), '.env.example'), 'utf8');
    const missing: string[] = [];
    for (const key of Object.keys(envSchema.shape)) {
      const pattern = new RegExp(`^#?\\s*${key}=`, 'm');
      if (!pattern.test(example)) missing.push(key);
    }
    expect(missing).toEqual([]);
  });
});
