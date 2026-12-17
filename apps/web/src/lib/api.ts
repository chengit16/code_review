import { type Client, createClient, createConfig } from './api-client/client';
import type { ProblemDetails } from './api-client/types.gen';
import { API_BASE_URL } from './env';

export type { Client };

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface CreateApiClientOptions {
  headers?: HeadersInit;
  timeoutMs?: number;
  requestId?: string;
  csrfCookieName?: string;
}

/** 从浏览器 Cookie 中读取指定键（仅客户端可用）。 */
export function readBrowserCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const pairs = document.cookie.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return undefined;
}

/**
 * 按请求隔离的客户端工厂：服务端 SSR 可传入当次请求的 Cookie / Authorization / X-Request-Id，
 * 浏览器端默认携带凭据并自动对写请求注入双提交 CSRF 头。
 */
export function createApiClient(options: CreateApiClientOptions = {}): Client {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const csrfCookieName = options.csrfCookieName ?? 'csrf_token';

  return createClient(
    createConfig({
      baseUrl: API_BASE_URL,
      ...(options.headers === undefined ? {} : { headers: options.headers }),
      fetch: (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const signal =
          init?.signal === undefined || init.signal === null
            ? timeoutSignal
            : AbortSignal.any([init.signal, timeoutSignal]);

        const headers = new Headers(
          init?.headers ??
            (input instanceof Request ? input.headers : undefined),
        );
        if (!headers.has('x-request-id')) {
          headers.set('x-request-id', options.requestId ?? crypto.randomUUID());
        }
        const method = (
          init?.method ?? (input instanceof Request ? input.method : 'GET')
        ).toUpperCase();
        if (MUTATING_METHODS.has(method) && !headers.has('x-csrf-token')) {
          const csrfToken = readBrowserCookie(csrfCookieName);
          if (csrfToken !== undefined) {
            headers.set('x-csrf-token', csrfToken);
          }
        }

        return fetch(input, {
          ...init,
          headers,
          credentials: init?.credentials ?? 'include',
          signal,
        });
      },
    }),
  );
}

/** 默认客户端实例：供浏览器端直接复用。 */
export const apiClient = createApiClient();
export const client = apiClient;

export interface ParsedProblem {
  message: string;
  fieldErrors: Record<string, string>;
}

/** 把 RFC 9457 ProblemDetails 归一化为页面可直接展示的文案与字段级错误。 */
export function parseProblemDetails(error: unknown): ParsedProblem {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const problem = error as Partial<ProblemDetails>;
    const fieldErrors: Record<string, string> = {};
    for (const item of problem.errors ?? []) {
      if (item.path && item.message && fieldErrors[item.path] === undefined) {
        fieldErrors[item.path] = item.message;
      }
    }
    return {
      message: problem.detail ?? problem.title ?? '请求失败，请检查输入后重试',
      fieldErrors,
    };
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'detail' in error &&
    typeof (error as { detail?: unknown }).detail === 'string'
  ) {
    return {
      message: (error as { detail: string }).detail,
      fieldErrors: {},
    };
  }
  if (error instanceof Error && error.message.length > 0) {
    return { message: error.message, fieldErrors: {} };
  }
  return { message: '网络连接异常，请确认服务已启动', fieldErrors: {} };
}
