import { Injectable } from '@nestjs/common';
import type { Page, PageQuery } from '@ocr/shared';
import { PrismaService } from '../../../platform/prisma';
import type { AgentScheme } from '../domain/agent-scheme.entity';
import type { AgentSchemeRepository } from '../domain/agent-scheme.repository';
import { toAgentSchemeDomain } from './agent-scheme.mapper';

@Injectable()
export class AgentSchemePrismaRepository implements AgentSchemeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    params: PageQuery & { onlyActive?: boolean },
  ): Promise<Page<AgentScheme>> {
    const where = {
      deletedAt: null,
      ...(params.onlyActive ? { isActive: true } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.agentScheme.findMany({
        where,
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      this.prisma.agentScheme.count({ where }),
    ]);

    return {
      items: rows.map(toAgentSchemeDomain),
      page: params.page,
      pageSize: params.pageSize,
      total,
    };
  }

  async findById(id: string): Promise<AgentScheme | null> {
    const row = await this.prisma.agentScheme.findFirst({
      where: { id, deletedAt: null },
    });
    return row === null ? null : toAgentSchemeDomain(row);
  }

  async findDefault(): Promise<AgentScheme | null> {
    const row = await this.prisma.agentScheme.findFirst({
      where: { deletedAt: null, isActive: true, isDefault: true },
      orderBy: { updatedAt: 'desc' },
    });
    return row === null ? null : toAgentSchemeDomain(row);
  }

  async findByName(name: string): Promise<AgentScheme | null> {
    const row = await this.prisma.agentScheme.findFirst({
      where: { name, deletedAt: null },
    });
    return row === null ? null : toAgentSchemeDomain(row);
  }

  async save(scheme: AgentScheme): Promise<AgentScheme> {
    const data = scheme.toJSON();
    return this.prisma.withTransaction(async (tx) => {
      if (data.isDefault) {
        await tx.agentScheme.updateMany({
          where: { deletedAt: null, isDefault: true },
          data: { isDefault: false },
        });
      }
      const created = await tx.agentScheme.create({
        data: {
          id: data.id,
          name: data.name,
          description: data.description,
          modelName: data.modelName,
          baseUrl: data.baseUrl,
          apiKeyEnvVar: data.apiKeyEnvVar,
          apiKeyCiphertext: scheme.apiKeyCiphertext,
          apiKeyMask: scheme.apiKeyMask,
          reasoningEffort: data.reasoningEffort,
          systemPrompt: data.systemPrompt,
          maxSteps: data.maxSteps,
          isDefault: data.isDefault,
          isActive: data.isActive,
        },
      });
      return toAgentSchemeDomain(created);
    });
  }

  async update(scheme: AgentScheme): Promise<AgentScheme> {
    const data = scheme.toJSON();
    return this.prisma.withTransaction(async (tx) => {
      if (data.isDefault) {
        await tx.agentScheme.updateMany({
          where: { deletedAt: null, isDefault: true, id: { not: data.id } },
          data: { isDefault: false },
        });
      }
      const updated = await tx.agentScheme.update({
        where: { id: data.id },
        data: {
          name: data.name,
          description: data.description,
          modelName: data.modelName,
          baseUrl: data.baseUrl,
          apiKeyEnvVar: data.apiKeyEnvVar,
          apiKeyCiphertext: scheme.apiKeyCiphertext,
          apiKeyMask: scheme.apiKeyMask,
          reasoningEffort: data.reasoningEffort,
          systemPrompt: data.systemPrompt,
          maxSteps: data.maxSteps,
          isDefault: data.isDefault,
          isActive: data.isActive,
        },
      });
      return toAgentSchemeDomain(updated);
    });
  }

  async softDelete(id: string): Promise<boolean> {
    const result = await this.prisma.agentScheme.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), isDefault: false, isActive: false },
    });
    return result.count > 0;
  }
}
