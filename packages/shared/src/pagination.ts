import { z } from 'zod';

/** 分页查询参数：页码从 1 开始，单页上限 100。 */
export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PageQuery = z.infer<typeof pageQuerySchema>;

/** 分页响应形状：所有列表接口共用。 */
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export function pageOf<T>(
  items: T[],
  total: number,
  query: PageQuery,
): Page<T> {
  return { items, page: query.page, pageSize: query.pageSize, total };
}
