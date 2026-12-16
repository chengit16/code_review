import type { HelmetOptions } from 'helmet';

/**
 * 安全头选项（SEC-4）：生产必须开启 CSP；开发与测试关闭 CSP，
 * 避免 Swagger UI 的 http 资源被 upgrade-insecure-requests 拦掉。
 */
export function helmetOptions(nodeEnv: string): HelmetOptions {
  return nodeEnv === 'production' ? {} : { contentSecurityPolicy: false };
}
