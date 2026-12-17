import { REASONING_EFFORTS } from '@ocr/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const agentSchemeResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  modelName: z.string(),
  baseUrl: z.string().nullable(),
  apiKeyEnvVar: z.string(),
  hasApiKey: z.boolean(),
  apiKeyMask: z.string().nullable(),
  reasoningEffort: z.enum(REASONING_EFFORTS),
  systemPrompt: z.string(),
  maxSteps: z.number().int(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export class AgentSchemeResponseDto extends createZodDto(
  agentSchemeResponseSchema,
) {}

export const agentSchemePageResponseSchema = z.object({
  items: z.array(agentSchemeResponseSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export class AgentSchemePageResponseDto extends createZodDto(
  agentSchemePageResponseSchema,
) {}
