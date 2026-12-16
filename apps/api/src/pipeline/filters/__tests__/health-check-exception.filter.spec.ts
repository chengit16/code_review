import type { ArgumentsHost } from '@nestjs/common';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { HealthCheckExceptionFilter } from '../health-check-exception.filter';

function makeHost(): { host: ArgumentsHost; json: ReturnType<typeof vi.fn> } {
  const json = vi.fn();
  let response: {
    status: ReturnType<typeof vi.fn>;
    json: typeof json;
  };
  const status = vi.fn(() => response);
  response = { status, json };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ url: '/readyz' }),
    }),
  } as unknown as ArgumentsHost;
  return { host, json };
}

describe('HealthCheckExceptionFilter', () => {
  it('redacts failure messages and codes', () => {
    const { host, json } = makeHost();
    const exception = new ServiceUnavailableException({
      status: 'error',
      info: {},
      error: {
        database: {
          status: 'down',
          responseTime: 12,
          message: 'connect ECONNREFUSED 10.0.0.5:5432',
          code: 'P1001',
        },
      },
      details: {
        database: {
          status: 'down',
          responseTime: 12,
          message: 'connect ECONNREFUSED 10.0.0.5:5432',
          code: 'P1001',
        },
      },
    });

    new HealthCheckExceptionFilter().catch(exception, host);
    const body = json.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body).toEqual({
      status: 'error',
      info: {},
      error: {
        database: {
          status: 'down',
          responseTime: 12,
          message: 'check failed',
        },
      },
      details: {
        database: {
          status: 'down',
          responseTime: 12,
          message: 'check failed',
        },
      },
    });
    expect(JSON.stringify(body)).not.toContain('10.0.0.5');
    expect(JSON.stringify(body)).not.toContain('P1001');
  });
});
