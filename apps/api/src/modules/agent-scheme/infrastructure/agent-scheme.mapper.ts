import type { AgentScheme as PrismaAgentScheme } from '../../../platform/prisma/generated/client';
import { AgentScheme } from '../domain/agent-scheme.entity';

export function toAgentSchemeDomain(row: PrismaAgentScheme): AgentScheme {
  return AgentScheme.restore({
    id: row.id,
    name: row.name,
    description: row.description,
    modelName: row.modelName,
    baseUrl: row.baseUrl,
    apiKeyEnvVar: row.apiKeyEnvVar,
    apiKeyCiphertext: row.apiKeyCiphertext,
    apiKeyMask: row.apiKeyMask,
    reasoningEffort: row.reasoningEffort,
    systemPrompt: row.systemPrompt,
    maxSteps: row.maxSteps,
    isDefault: row.isDefault,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
