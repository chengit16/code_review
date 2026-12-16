import { describe, expect, it } from 'vitest';
import { readCookie } from '../cookies';

describe('readCookie', () => {
  it('解析普通 cookie', () => {
    expect(readCookie('a=1; cs_csrf=token', 'cs_csrf')).toBe('token');
  });

  it('畸形百分号编码不抛异常', () => {
    expect(() => readCookie('cs_csrf=%', 'cs_csrf')).not.toThrow();
    expect(readCookie('cs_csrf=%', 'cs_csrf')).toBeUndefined();
  });
});
