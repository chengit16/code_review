import type { INestApplication } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { setupApp } from '../app.setup';
import { helmetOptions } from '../config/http-security';

describe('helmetOptions', () => {
  it('生产环境保留 CSP（SEC-4）', () => {
    expect(helmetOptions('production')).toEqual({});
  });

  it('开发与测试关闭 CSP，避免 Swagger UI 被拦截', () => {
    expect(helmetOptions('development')).toEqual({
      contentSecurityPolicy: false,
    });
    expect(helmetOptions('test')).toEqual({ contentSecurityPolicy: false });
  });
});

describe('setupApp', () => {
  it('关闭 x-powered-by 并配置 trust proxy', () => {
    process.env.DATABASE_URL ??=
      'postgresql://placeholder:placeholder@localhost:5432/placeholder';
    const app = {
      use: vi.fn(),
      disable: vi.fn(),
      set: vi.fn(),
      useBodyParser: vi.fn(),
      setGlobalPrefix: vi.fn(),
      enableCors: vi.fn(),
    } as unknown as INestApplication & {
      disable: ReturnType<typeof vi.fn>;
      set: ReturnType<typeof vi.fn>;
    };

    setupApp(app);

    expect(app.disable).toHaveBeenCalledWith('x-powered-by');
    expect(app.set).toHaveBeenCalledWith('trust proxy', false);
  });
});
