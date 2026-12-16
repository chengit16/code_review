import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../lib/env';

describe('parseEnv', () => {
  it('非生产环境允许本地缺省值', () => {
    const env = parseEnv({ NODE_ENV: 'development' });
    expect(env.publicApiBaseUrl).toBe('http://localhost:3011');
    expect(env.siteUrl).toBe('http://localhost:3010');
  });

  it('生产缺变量直接抛错，不允许静默回落', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(/env/);
  });

  it('服务端优先使用内网地址', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      NEXT_PUBLIC_API_BASE_URL: 'https://api.example.com',
      API_INTERNAL_URL: 'http://api:3011',
      NEXT_PUBLIC_SITE_URL: 'https://example.com',
    });
    expect(env.publicApiBaseUrl).toBe('https://api.example.com');
    expect(env.serverApiBaseUrl).toBe('http://api:3011');
    expect(env.siteUrl).toBe('https://example.com');
  });

  it('统一去掉站点与 API 的尾斜杠', () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      NEXT_PUBLIC_API_BASE_URL: 'https://api.example.com/',
      NEXT_PUBLIC_SITE_URL: 'https://example.com/',
    });
    expect(env.publicApiBaseUrl).toBe('https://api.example.com');
    expect(env.siteUrl).toBe('https://example.com');
  });

  it('非法 URL 报错', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'test',
        NEXT_PUBLIC_API_BASE_URL: 'not-a-url',
      }),
    ).toThrow(/NEXT_PUBLIC_API_BASE_URL/);
  });

  it('.env.example 登记全部环境变量', () => {
    const example = readFileSync(join(process.cwd(), '.env.example'), 'utf8');
    for (const key of [
      'NEXT_PUBLIC_API_BASE_URL',
      'API_INTERNAL_URL',
      'NEXT_PUBLIC_SITE_URL',
      'LEGACY_API_INTERNAL_URL',
    ]) {
      expect(example, key).toMatch(new RegExp(`^#?\\s*${key}=`, 'm'));
    }
  });

  it('非生产环境提供存量 FastAPI 默认内网地址并支持自定义覆写', () => {
    const devEnv = parseEnv({ NODE_ENV: 'development' });
    expect(devEnv.legacyApiInternalUrl).toBe('http://127.0.0.1:8781');

    const customEnv = parseEnv({
      NODE_ENV: 'production',
      NEXT_PUBLIC_API_BASE_URL: 'https://api.example.com',
      NEXT_PUBLIC_SITE_URL: 'https://example.com',
      LEGACY_API_INTERNAL_URL: 'http://legacy-api:8000/',
    });
    expect(customEnv.legacyApiInternalUrl).toBe('http://legacy-api:8000');
  });
});
