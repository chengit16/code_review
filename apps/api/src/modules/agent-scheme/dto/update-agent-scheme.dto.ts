import { REASONING_EFFORTS } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const updateAgentSchemeSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).optional(),
  modelName: z.string().trim().min(1).max(120).optional(),
  baseUrl: z
    .string()
    .trim()
    .url('模型网关地址必须为合法 URL')
    .nullable()
    .optional(),
  apiKey: z.string().trim().max(512).nullable().optional(),
  apiKeyEnvVar: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,63}$/, '必须为大写字母与下划线组成的环境变量名')
    .optional(),
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  systemPrompt: z.string().trim().min(10).max(8000).optional(),
  maxSteps: z.coerce.number().int().min(1).max(20).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export class UpdateAgentSchemeDto extends createZodDto(
  updateAgentSchemeSchema,
) {}
