import { AppError, type Page, type PageQuery } from '@ocr/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentScheme } from '../../domain/agent-scheme.entity';
import type { AgentSchemeRepository } from '../../domain/agent-scheme.repository';
import { AgentSchemeService } from '../agent-scheme.service';

class InMemoryAgentSchemeRepository implements AgentSchemeRepository {
  private readonly items = new Map<string, AgentScheme>();

  async list(
    params: PageQuery & { onlyActive?: boolean },
  ): Promise<Page<AgentScheme>> {
    const filtered = [...this.items.values()].filter((item) =>
      params.onlyActive ? item.isActive : true,
    );
    const start = (params.page - 1) * params.pageSize;
    return {
      items: filtered.slice(start, start + params.pageSize),
      page: params.page,
      pageSize: params.pageSize,
      total: filtered.length,
    };
  }

  async findById(id: string): Promise<AgentScheme | null> {
    return this.items.get(id) ?? null;
  }

  async findDefault(): Promise<AgentScheme | null> {
    return (
      [...this.items.values()].find(
        (item) => item.isActive && item.isDefault,
      ) ?? null
    );
  }

  async findByName(name: string): Promise<AgentScheme | null> {
    return [...this.items.values()].find((item) => item.name === name) ?? null;
  }

  async save(scheme: AgentScheme): Promise<AgentScheme> {
    if (scheme.isDefault) {
      for (const [key, item] of this.items.entries()) {
        if (item.isDefault) {
          this.items.set(key, item.patch({ isDefault: false }, new Date()));
        }
      }
    }
    this.items.set(scheme.id, scheme);
    return scheme;
  }

  async update(scheme: AgentScheme): Promise<AgentScheme> {
    return this.save(scheme);
  }

  async softDelete(id: string): Promise<boolean> {
    return this.items.delete(id);
  }
}

describe('AgentSchemeService', () => {
  let service: AgentSchemeService;

  beforeEach(() => {
    service = new AgentSchemeService(new InMemoryAgentSchemeRepository());
  });

  it('创建默认方案后可解析为执行快照，加密存储 API Key 且响应不泄露密文', async () => {
    const created = await service.create({
      name: '安全评审方案',
      modelName: 'gpt-5.4',
      apiKey: 'sk-bailian-live-1234567890abcd',
      systemPrompt: '严格审查安全漏洞、SQL 注入与并发竞态。',
      isDefault: true,
    });

    const serialized = created.toJSON();
    expect(serialized.hasApiKey).toBe(true);
    expect(serialized.apiKeyMask).toBe('sk-b••••abcd');
    expect(serialized).not.toHaveProperty('apiKeyCiphertext');
    expect(serialized).not.toHaveProperty('apiKey');

    const resolved = await service.resolveForExecution();
    expect(resolved.id).toBe(created.id);
    expect(resolved.modelName).toBe('gpt-5.4');
    expect(resolved.apiKey).toBe('sk-bailian-live-1234567890abcd');

    await expect(
      service.create({
        name: '安全评审方案',
        modelName: 'gpt-5.4',
        systemPrompt: '重复方案名称应当拒绝。',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });

  it('停用后的方案禁止用于评审执行', async () => {
    const created = await service.create({
      name: '灰度方案',
      modelName: 'qwen3-coder-plus',
      systemPrompt: '审查后端接口边界与异常处理逻辑。',
    });
    await service.update(created.id, { isActive: false });

    await expect(
      service.resolveForExecution(created.id),
    ).rejects.toBeInstanceOf(AppError);
    await expect(service.resolveForExecution(created.id)).rejects.toMatchObject(
      { code: 'CONFLICT', status: 409 },
    );
  });
});
