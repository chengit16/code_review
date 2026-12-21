import { LEGACY_API_BASE_URL } from './env';
import {
  type Client,
  createClient,
  createConfig,
} from './legacy-api-client/client';

export type { Client as LegacyClient };

/** 仅驻留内存的管理口令（admin 模式）；不写入任何浏览器存储。 */
let memoryAdminToken = '';

export function getLegacyAdminToken(): string {
  return memoryAdminToken;
}

export function setLegacyAdminToken(token: string): void {
  memoryAdminToken = token.trim();
}

export function clearLegacyAdminToken(): void {
  memoryAdminToken = '';
}

/** 生成幂等命令键，防止网络重试触发重复计费或重复入队。 */
export function createCommandId(): string {
  return crypto.randomUUID();
}

export interface CreateLegacyApiClientOptions {
  headers?: HeadersInit;
  timeoutMs?: number;
  requestId?: string;
}

function buildLegacyHeaders(
  initHeaders?: HeadersInit,
  fallbackHeaders?: HeadersInit,
  requestId?: string,
): Headers {
  const headers = new Headers(initHeaders ?? fallbackHeaders);
  if (!headers.has('x-request-id')) {
    headers.set('x-request-id', requestId ?? crypto.randomUUID());
  }
  if (memoryAdminToken.length > 0 && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${memoryAdminToken}`);
  }
  return headers;
}

/**
 * 过渡期存量 FastAPI 客户端工厂：浏览器走 /legacy-api 同域代理并自动携带 Session Cookie 或内存口令，
 * 服务端 SSR 直连内网存量服务地址。
 */
export function createLegacyApiClient(
  options: CreateLegacyApiClientOptions = {},
): Client {
  const timeoutMs = options.timeoutMs ?? 15_000;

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

        const headers = buildLegacyHeaders(
          init?.headers,
          input instanceof Request ? input.headers : undefined,
          options.requestId,
        );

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

/** 带鉴权与 no-store 的只读 JSON 拉取（用于按需读取 Webhook 明文 Token 等敏感接口）。 */
export async function legacyFetchNoStoreJson<T>(path: string): Promise<T> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const response = await fetch(`${LEGACY_API_BASE_URL}${normalized}`, {
    method: 'GET',
    headers: buildLegacyHeaders({ accept: 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    let detail = `请求失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === 'string' && body.detail.length > 0) {
        detail = body.detail;
      }
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

/** 带鉴权二进制拉取（用于受保护附件预览与文件下载）。 */
export async function legacyFetchBlob(path: string): Promise<Blob> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const response = await fetch(`${LEGACY_API_BASE_URL}${normalized}`, {
    method: 'GET',
    headers: buildLegacyHeaders(),
    credentials: 'include',
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`文件读取失败（HTTP ${response.status}）`);
  }
  return response.blob();
}

/** 触发浏览器下载存量后端导出的脱敏报告或诊断包。 */
export async function legacyDownloadFile(
  path: string,
  filename: string,
): Promise<void> {
  const blob = await legacyFetchBlob(path);
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 带鉴权的 multipart/form-data 上传（用于反馈截图上传等二进制端点）。 */
export async function legacyUploadFormData<T>(
  path: string,
  formData: FormData,
): Promise<T> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const response = await fetch(`${LEGACY_API_BASE_URL}${normalized}`, {
    method: 'POST',
    headers: buildLegacyHeaders(),
    body: formData,
    credentials: 'include',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    let detail = `上传失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === 'string' && body.detail.length > 0) {
        detail = body.detail;
      }
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

/** 带鉴权的原始二进制流上传（匹配存量 FastAPI /api/feedback/attachments 原始二进制接口）。 */
export async function legacyUploadBinary<T>(
  path: string,
  file: File,
  signal?: AbortSignal,
): Promise<T> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const timeoutSignal = AbortSignal.timeout(30_000);
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;
  const response = await fetch(`${LEGACY_API_BASE_URL}${normalized}`, {
    method: 'POST',
    headers: buildLegacyHeaders({
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'screenshot.png'),
    }),
    body: file,
    credentials: 'include',
    signal: combinedSignal,
  });
  if (!response.ok) {
    let detail = `上传失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === 'string' && body.detail.length > 0) {
        detail = body.detail;
      }
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}
