// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, readBrowserCookie } from '../api';

function extractHeaders(
  call: [input: RequestInfo | URL, init?: RequestInit] | undefined,
): Headers {
  const [input, init] = call ?? [];
  return new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
}

describe('createApiClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('默认携带 credentials=include 并透传 X-Request-Id', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    const client = createApiClient({ requestId: 'trace-xyz' });
    await client.get({ url: '/api/v1/notes' });

    const [, init] = fetchSpy.mock.calls[0] ?? [];
    expect(init?.credentials).toBe('include');
    expect(extractHeaders(fetchSpy.mock.calls[0]).get('x-request-id')).toBe(
      'trace-xyz',
    );
  });

  it('浏览器端写请求自动从 Cookie 注入 X-CSRF-Token', async () => {
    vi.spyOn(document, 'cookie', 'get').mockReturnValue(
      'csrf_token=csrf-abc-123',
    );
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: '1' })));

    const client = createApiClient();
    await client.post({ url: '/api/v1/notes', body: { title: 'hello' } });

    expect(readBrowserCookie('csrf_token')).toBe('csrf-abc-123');
    expect(extractHeaders(fetchSpy.mock.calls[0]).get('x-csrf-token')).toBe(
      'csrf-abc-123',
    );
  });
});
