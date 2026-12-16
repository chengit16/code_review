import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** 注册入参：邮箱规范 + 密码长度下限。 */
export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(72),
});

export type RegisterInput = z.infer<typeof registerSchema>;

/** 注册 DTO：校验、类型与 OpenAPI schema 的同一来源。 */
export class RegisterDto extends createZodDto(registerSchema) {}
