import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const publicUserResponseSchema = z.object({
  id: z.string(),
  email: z.email(),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.iso.datetime(),
});

export class PublicUserResponseDto extends createZodDto(
  publicUserResponseSchema,
) {}

export const authSessionResponseSchema = z.object({
  accessToken: z.string(),
  user: publicUserResponseSchema,
});

export class AuthSessionResponseDto extends createZodDto(
  authSessionResponseSchema,
) {}
