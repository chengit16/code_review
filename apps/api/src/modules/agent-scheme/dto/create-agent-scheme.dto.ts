import { REASONING_EFFORTS } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const createAgentSchemeSchema = z.object({
  name: z.string().trim().min(1, '方案名称不能为空').max(80),
  description: z.string().trim().max(500).default(''),
  modelName: z.string().trim().min(1, '模型名称不能为空').max(120),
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
    .default('MASTRA_DEFAULT_API_KEY'),
  reasoningEffort: z.enum(REASONING_EFFORTS).default('MEDIUM'),
  systemPrompt: z
    .string()
    .trim()
    .min(10, '系统提示词不能少于 10 个字符')
    .max(8000),
  maxSteps: z.coerce.number().int().min(1).max(20).default(6),
  isDefault: z.boolean().default(false),
});

export class CreateAgentSchemeDto extends createZodDto(
  createAgentSchemeSchema,
) {}
