import { timingSafeEqual } from 'node:crypto';

/** refresh 只走 httpOnly cookie；CSRF 用双提交 cookie + 请求头。 */
export const REFRESH_COOKIE = 'cs_refresh';
export const CSRF_COOKIE = 'cs_csrf';

/** 从 Cookie 请求头里取一个值（不引入 cookie-parser）。 */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 定长比较，避免用比较时间泄露令牌内容。 */
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
