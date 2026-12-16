import { LEGACY_API_BASE_URL } from './env';
import {
  type Client,
  createClient,
  createConfig,
} from './legacy-api-client/client';

export type { Client as LegacyClient };

export interface CreateLegacyApiClientOptions {
  headers?: HeadersInit;
  timeoutMs?: number;
  requestId?: string;
}

/**
 * 过渡期存量 FastAPI 客户端工厂：浏览器走 /legacy-api 同域代理并自动携带 Session Cookie，
 * 服务端 SSR 直连内网存量服务地址。
 */
export function createLegacyApiClient(
  options: CreateLegacyApiClientOptions = {},
): Client {
  const timeoutMs = options.timeoutMs ?? 10_000;

  return createClient(
    createConfig({
      baseUrl: LEGACY_API_BASE_URL,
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

/** 过渡期存量后端默认客户端实例。 */
export const legacyApiClient = createLegacyApiClient();
