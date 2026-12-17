import { REASONING_EFFORTS } from '@ocr/shared';
import { z } from 'zod';

export const agentSchemeFormSchema = z.object({
  name: z.string().trim().min(1, '方案名称不能为空').max(80),
  description: z.string().trim().max(500).default(''),
  modelName: z.string().trim().min(1, '模型名称不能为空').max(120),
  baseUrl: z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^https?:\/\/.+/.test(value),
      '网关地址必须以 http:// 或 https:// 开头',
    ),
  apiKey: z.string().trim().max(512, 'API Key 长度不能超过 512 个字符'),
  reasoningEffort: z.enum(REASONING_EFFORTS),
  systemPrompt: z.string().trim().min(10, '系统提示词不少于 10 字').max(8000),
  maxSteps: z.coerce.number().int().min(1).max(20),
  isDefault: z.boolean(),
});

export type AgentSchemeFormValues = z.infer<typeof agentSchemeFormSchema>;
