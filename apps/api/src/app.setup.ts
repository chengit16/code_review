import { type INestApplication, RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { env } from './config/env';
import { helmetOptions } from './config/http-security';

/**
 * HTTP 装配：main 与 e2e 共用，保证测试跑在真实中间件上。
 * 安全头始终生效；开发环境只关 CSP，避免 Swagger UI 被 upgrade-insecure-requests 拦截。
 * @param app - Nest 应用实例。
 */
export function setupApp(app: INestApplication): void {
  app.use(helmet(helmetOptions(env.NODE_ENV)));
  // 隐藏框架指纹并按配置信任反向代理（确保限流与审计获取真实客户端 IP）
  const http = app as NestExpressApplication;
  http.disable('x-powered-by');
  http.set('trust proxy', env.TRUST_PROXY);
  // 请求体上限：超过 1MB 由 body-parser 抛 413，再由异常过滤器转成 Problem Details
  http.useBodyParser('json', { limit: '1mb' });
  http.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'healthz', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
    ],
  });
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
}
