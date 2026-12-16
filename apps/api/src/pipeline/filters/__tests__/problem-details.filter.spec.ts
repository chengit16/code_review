import { type ArgumentsHost, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ProblemDetails } from '@ocr/shared';
import { ZodValidationException } from '../../pipes';
import { ProblemDetailsExceptionFilter } from '../problem-details.filter';

function makeHost(url = '/api/v1/notes'): {
  host: ArgumentsHost;
  json: ReturnType<typeof vi.fn>;
} {
  const json = vi.fn();
  let response: {
    status: ReturnType<typeof vi.fn>;
    type: ReturnType<typeof vi.fn>;
    header: ReturnType<typeof vi.fn>;
    json: typeof json;
  };
  const status = vi.fn(() => response);
  const type = vi.fn(() => response);
  const header = vi.fn(() => response);
  response = { status, type, header, json };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ url, headers: {} }),
    }),
  } as unknown as ArgumentsHost;
  return { host, json };
}

describe('ProblemDetailsExceptionFilter', () => {
  it('keeps field errors for validation failures', () => {
    const { host, json } = makeHost();
    new ProblemDetailsExceptionFilter().catch(
      new ZodValidationException([{ path: 'title', message: 'too small' }]),
      host,
    );
    const body = json.mock.calls[0]?.[0] as ProblemDetails;
    expect(body.status).toBe(400);
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.errors).toEqual([{ path: 'title', message: 'too small' }]);
  });

  it('maps Prisma unique conflicts to 409', () => {
    const { host, json } = makeHost('/api/v1/auth/register');
    new ProblemDetailsExceptionFilter().catch(
      Object.assign(new Error('unique'), { code: 'P2002' }),
      host,
    );
    const body = json.mock.calls[0]?.[0] as ProblemDetails;
    expect(body.status).toBe(409);
    expect(body.code).toBe('CONFLICT');
    expect(body.detail).toBe('资源已存在');
  });

  it('does not leak internal error details on 500 and logs structured fields', () => {
    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { host, json } = makeHost('/api/v1/notes');
    new ProblemDetailsExceptionFilter().catch(
      new Error('db password=secret'),
      host,
    );
    const logged = errorSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    errorSpy.mockRestore();
    const body = json.mock.calls[0]?.[0] as ProblemDetails;
    expect(body.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(logged).toMatchObject({
      path: '/api/v1/notes',
      status: 500,
    });
    expect(typeof logged.traceId).toBe('string');
  });

  it('maps 422 status to Unprocessable Entity title', async () => {
    const { HttpException } = await import('@nestjs/common');
    const { host, json } = makeHost('/api/v1/notes');
    new ProblemDetailsExceptionFilter().catch(
      new HttpException('语义错误', 422),
      host,
    );
    const body = json.mock.calls[0]?.[0] as ProblemDetails;
    expect(body.status).toBe(422);
    expect(body.title).toBe('Unprocessable Entity');
  });
});
