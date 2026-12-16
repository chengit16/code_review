import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppError,
  type Page,
  type PageQuery,
  type ReasoningEffort,
} from '@ocr/shared';
import {
  AgentScheme,
  type AgentSchemeProps,
} from '../domain/agent-scheme.entity';
import {
  AGENT_SCHEME_REPOSITORY,
  type AgentSchemeRepository,
} from '../domain/agent-scheme.repository';

export interface CreateAgentSchemeInput {
  name: string;
  description?: string;
  modelName: string;
  baseUrl?: string | null;
  apiKeyEnvVar?: string;
  reasoningEffort?: ReasoningEffort;
  systemPrompt: string;
  maxSteps?: number;
  isDefault?: boolean;
}

export interface UpdateAgentSchemeInput {
  name?: string;
  description?: string;
  modelName?: string;
  baseUrl?: string | null;
  apiKeyEnvVar?: string;
  reasoningEffort?: ReasoningEffort;
  systemPrompt?: string;
  maxSteps?: number;
  isDefault?: boolean;
  isActive?: boolean;
}

@Injectable()
export class AgentSchemeService {
  constructor(
    @Inject(AGENT_SCHEME_REPOSITORY)
    private readonly repository: AgentSchemeRepository,
  ) {}

  list(
    params: PageQuery & { onlyActive?: boolean },
  ): Promise<Page<AgentScheme>> {
    return this.repository.list(params);
  }

  async get(id: string): Promise<AgentScheme> {
    const scheme = await this.repository.findById(id);
    if (scheme === null) {
      throw new AppError('NOT_FOUND', '评审方案不存在', 404);
    }
    return scheme;
  }

  /** 解析执行用方案快照（供跨模块只经本服务调用，满足 ARC-1）。 */
  async resolveForExecution(schemeId?: string): Promise<AgentSchemeProps> {
    const scheme =
      schemeId === undefined
        ? await this.repository.findDefault()
        : await this.repository.findById(schemeId);

    if (scheme === null) {
      throw new AppError(
        'NOT_FOUND',
        schemeId === undefined
          ? '尚未配置默认 Mastra 评审方案'
          : '指定评审方案不存在',
        404,
      );
    }
    if (!scheme.isActive) {
      throw new AppError('CONFLICT', '指定评审方案已停用', 409);
    }
    return scheme.toJSON();
  }

  async create(input: CreateAgentSchemeInput): Promise<AgentScheme> {
    const existing = await this.repository.findByName(input.name.trim());
    if (existing !== null) {
      throw new AppError('CONFLICT', '同名评审方案已存在', 409);
    }
    const entity = AgentScheme.create({
      id: randomUUID(),
      ...input,
      now: new Date(),
    });
    return this.repository.save(entity);
  }

  async update(
    id: string,
    input: UpdateAgentSchemeInput,
  ): Promise<AgentScheme> {
    const current = await this.get(id);
    if (input.name !== undefined && input.name.trim() !== current.name) {
      const conflict = await this.repository.findByName(input.name.trim());
      if (conflict !== null && conflict.id !== id) {
        throw new AppError('CONFLICT', '同名评审方案已存在', 409);
      }
    }
    const next = current.patch(input, new Date());
    return this.repository.update(next);
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.repository.softDelete(id);
    if (!deleted) {
      throw new AppError('NOT_FOUND', '评审方案不存在', 404);
    }
  }
}
