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
  username: z.string().trim().min(2, '用户名至少 2 位').max(64),
  password: z.string().min(6, '初始密码至少 6 位').max(128),
  role: z.enum(['admin', 'developer', 'viewer']),
});

export type UserItem = z.infer<typeof userItemSchema>;
export type CreateUserFormValues = z.infer<typeof createUserFormSchema>;
