import { z } from 'zod';

/** 构建期与运行期共用的环境变量校验；缺省值只在非生产生效。 */
const schema = z.object({
  NEXT_PUBLIC_API_BASE_URL: z.string().url(),
  API_INTERNAL_URL: z.string().url().optional(),
  NEXT_PUBLIC_SITE_URL: z.string().url(),
  LEGACY_API_INTERNAL_URL: z.string().url().optional(),
});

export interface AppEnv {
  /** 浏览器可访问的 API 基地址（构建期内联）。 */
  publicApiBaseUrl: string;
  /** 服务端 SSR 使用的 API 基地址：容器内走内网地址，缺省回落到公网地址。 */
  serverApiBaseUrl: string;
  /** 站点地址，用于 sitemap / robots。 */
  siteUrl: string;
  /** 过渡期存量 FastAPI 服务端地址；生产未注入时为空字符串（关闭代理）。 */
  legacyApiInternalUrl: string;
}

/**
 * 纯函数：把环境变量解析成配置，非法直接抛错，避免部署后才暴露。
 * @param input - 通常传 process.env。
 */
export function parseEnv(input: Record<string, string | undefined>): AppEnv {
  const fallback =
    input.NODE_ENV === 'production' ? undefined : 'http://localhost';

  const parsed = schema.safeParse({
    NEXT_PUBLIC_API_BASE_URL:
      input.NEXT_PUBLIC_API_BASE_URL ??
      (fallback === undefined ? undefined : fallback + ':3011'),
    ...(input.API_INTERNAL_URL === undefined
      ? {}
      : { API_INTERNAL_URL: input.API_INTERNAL_URL }),
    NEXT_PUBLIC_SITE_URL:
      input.NEXT_PUBLIC_SITE_URL ??
      (fallback === undefined ? undefined : fallback + ':3010'),
    ...(input.LEGACY_API_INTERNAL_URL === undefined
      ? fallback === undefined
        ? {}
        : { LEGACY_API_INTERNAL_URL: 'http://127.0.0.1:8000' }
      : { LEGACY_API_INTERNAL_URL: input.LEGACY_API_INTERNAL_URL }),
  });

  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => issue.path.join('.') + ' ' + issue.message)
      .join('; ');
    throw new Error('[env] 环境变量不合法: ' + detail);
  }

  const publicApiBaseUrl = parsed.data.NEXT_PUBLIC_API_BASE_URL.replace(
    /\/+$/,
    '',
  );
  const serverApiBaseUrl = (
    parsed.data.API_INTERNAL_URL ?? parsed.data.NEXT_PUBLIC_API_BASE_URL
  ).replace(/\/+$/, '');

  return {
    publicApiBaseUrl,
    serverApiBaseUrl,
    siteUrl: parsed.data.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, ''),
    legacyApiInternalUrl: (parsed.data.LEGACY_API_INTERNAL_URL ?? '').replace(
      /\/+$/,
      '',
    ),
  };
}

// 直接成员访问让 Next 在构建期把 NEXT_PUBLIC_* 内联进 server 与 client bundle；
// 传 process.env 对象会阻止内联，standalone 运行时会因缺变量整体失败。
const publicApiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
const publicSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
const internalApiBaseUrl = process.env.API_INTERNAL_URL;
const legacyApiInternalUrl = process.env.LEGACY_API_INTERNAL_URL;

export const env = parseEnv({
  ...(process.env.NODE_ENV === undefined
    ? {}
    : { NODE_ENV: process.env.NODE_ENV }),
  ...(publicApiBaseUrl === undefined
    ? {}
    : { NEXT_PUBLIC_API_BASE_URL: publicApiBaseUrl }),
  ...(publicSiteUrl === undefined
    ? {}
    : { NEXT_PUBLIC_SITE_URL: publicSiteUrl }),
  ...(internalApiBaseUrl === undefined
    ? {}
    : { API_INTERNAL_URL: internalApiBaseUrl }),
  ...(legacyApiInternalUrl === undefined
    ? {}
    : { LEGACY_API_INTERNAL_URL: legacyApiInternalUrl }),
});

/** 客户端与服务端各用各的基地址：SSR 在容器内走 API_INTERNAL_URL。 */
export const API_BASE_URL =
  typeof window === 'undefined' ? env.serverApiBaseUrl : env.publicApiBaseUrl;

/** 过渡期存量 FastAPI 基地址：浏览器走同域代理，SSR 走内网直连。 */
export const LEGACY_API_BASE_URL =
  typeof window === 'undefined' ? env.legacyApiInternalUrl : '/legacy-api';

export const SITE_URL = env.siteUrl;
