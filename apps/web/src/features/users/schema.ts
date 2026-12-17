import { z } from 'zod';

export const userItemSchema = z
  .object({
    id: z.number(),
    username: z.string(),
    role: z.string(),
    is_active: z.boolean().optional(),
    source: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
  })
  .passthrough();

export const userListSchema = z.array(userItemSchema);

export const createUserFormSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{3,64}$/, '用户名需为 3~64 位字母数字或 ._-'),
  password: z.string().min(12, '初始密码至少 12 位').max(128),
  role: z.enum(['admin', 'reviewer', 'reader']),
});

export type UserItem = z.infer<typeof userItemSchema>;
export type CreateUserFormValues = z.infer<typeof createUserFormSchema>;
