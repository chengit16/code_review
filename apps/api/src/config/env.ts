import 'dotenv/config';
import { z } from 'zod';

/** 解析信任代理配置：支持 true / false / 代理跳数（非负整数）。 */
function parseTrustProxy(
  value: string,
  ctx: z.RefinementCtx,
): boolean | number {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  ctx.addIssue({
    code: 'custom',
    message: 'TRUST_PROXY 必须是 true、false 或非负整数',
  });
  return z.NEVER;
}

/** 环境变量 schema：启动期校验，失败即退出。 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3011),
  DATABASE_URL: z.string().min(1),
  DATABASE_SCHEMA: z
    .string()
    .regex(
      /^[a-z_][a-z0-9_]*$/,
      'DATABASE_SCHEMA 必须是合法的 PostgreSQL 标识符',
    )
    .default('v2'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('debug'),
  TRUST_PROXY: z.string().default('false').transform(parseTrustProxy),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  LOG_PRETTY: z.stringbool().default(false),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default('dev-only-access-secret-change-me-0001'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32)
    .default('dev-only-refresh-secret-change-me-01'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(604_800),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3010')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  MASTRA_MOCK_MODE: z.stringbool().default(false),
  MASTRA_DEFAULT_BASE_URL: z.string().url().optional(),
  MASTRA_DEFAULT_API_KEY: z.string().optional(),
  SECRET_ENCRYPTION_KEY: z.string().min(32).optional(),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(3_000),
  WORKER_LEASE_MS: z.coerce.number().int().positive().default(120_000),
  LEGACY_API_BASE_URL: z.string().url().optional(),
  INTERNAL_SHADOW_TOKEN: z.string().min(16).optional(),
  MASTRA_FEISHU_WEBHOOK_URL: z.string().url().optional(),
  MASTRA_GITLAB_BASE_URL: z.string().url().optional(),
  MASTRA_GITLAB_TOKEN: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    '[env] 环境变量校验失败:',
    JSON.stringify(parsed.error.issues, null, 2),
  );
  process.exit(1);
}

// 生产环境安全断言：缺必需项必须明确失败，禁止静默采用开发默认值
const DEV_JWT_ACCESS_SECRET = 'dev-only-access-secret-change-me-0001';
const DEV_JWT_REFRESH_SECRET = 'dev-only-refresh-secret-change-me-01';

if (parsed.data.NODE_ENV === 'production') {
  const violations: string[] = [];
  if (process.env.CORS_ORIGINS === undefined) {
    violations.push('CORS_ORIGINS 未注入');
  }
  if (parsed.data.LOG_PRETTY) {
    violations.push('LOG_PRETTY 在生产环境必须为 false');
  }
  if (process.env.JWT_ACCESS_SECRET === undefined) {
    violations.push('JWT_ACCESS_SECRET 未注入');
  } else if (parsed.data.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET) {
    violations.push('JWT_ACCESS_SECRET 仍是开发默认值');
  }
  if (process.env.JWT_REFRESH_SECRET === undefined) {
    violations.push('JWT_REFRESH_SECRET 未注入');
  } else if (parsed.data.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_SECRET) {
    violations.push('JWT_REFRESH_SECRET 仍是开发默认值');
  }
  if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_REFRESH_SECRET) {
    violations.push('JWT_ACCESS_SECRET 与 JWT_REFRESH_SECRET 不能相同');
  }
  if (violations.length > 0) {
    console.error('[env] 生产环境断言失败:', violations);
    process.exit(1);
  }
}

/** 校验通过的环境变量；失败时进程已退出。 */
export const env: Env = parsed.data;
