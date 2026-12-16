import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** 登录入参：只做形状校验，不泄露密码策略细节。 */
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(72),
});

export type LoginInput = z.infer<typeof loginSchema>;

/** 登录 DTO。 */
export class LoginDto extends createZodDto(loginSchema) {}
