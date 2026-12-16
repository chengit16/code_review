import { describe, expect, it, vi } from 'vitest';
import type { AgentReviewDetailProps } from '../../domain/agent-review-run.entity';
import { WebhookReviewPublisher } from '../webhook-review.publisher';

function buildDetail(
  overrides: Partial<AgentReviewDetailProps> = {},
): AgentReviewDetailProps {
  const now = new Date('2026-12-17T00:00:00.000Z');
  return {
    id: 'run-1',
    schemeId: 'scheme-1',
    repositoryPath: 'seakoi/open-code-review',
    mrIid: 12,
    commitSha: 'abcdef123456',
    sourceBranch: 'feat/mastra',
    targetBranch: 'main',
    diffContent: '+const x = 1;',
    reviewRulesText: null,
    contextFilesJson: null,
    mode: 'PRIMARY',
    status: 'SUCCEEDED',
    legacyJobId: null,
    summary: '发现 1 条高危问题',
    errorMessage: null,
    modelUsed: 'gpt-5.4',
    promptTokens: 100,
    completionTokens: 50,
    durationMs: 300,
    publicationStatus: 'SKIPPED',
    publicationMessage: null,
    publishedAt: null,
    workerId: 'w-1',
    leaseExpiresAt: null,
    startedAt: now,
    finishedAt: now,
    createdAt: now,
    updatedAt: now,
    findingCount: 1,
    findings: [
      {
        id: 'f-1',
        runId: 'run-1',
        filePath: 'src/query.ts',
        lineStart: 8,
        lineEnd: 8,
        severity: 'HIGH',
        category: 'security',
        title: '禁止原始 SQL 拼接',
        description: '存在注入风险',
        suggestion: '使用参数化查询',
        confidence: 0.95,
        createdAt: now,
      },
    ],
    ...overrides,
  };
}

describe('WebhookReviewPublisher', () => {
  it('SHADOW 模式严禁触发外发，直接返回 SKIPPED', async () => {
    const fetchMock = vi.fn();
    const publisher = new WebhookReviewPublisher({
      feishuWebhookUrl: 'https://open.feishu.cn/hook/test',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await publisher.publish(buildDetail({ mode: 'SHADOW' }));
    expect(result.status).toBe('SKIPPED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PRIMARY 模式未配置外部目标时返回 SKIPPED', async () => {
    const publisher = new WebhookReviewPublisher({
      feishuWebhookUrl: undefined,
      gitlabBaseUrl: undefined,
      gitlabToken: undefined,
    });

    const result = await publisher.publish(buildDetail());
    expect(result.status).toBe('SKIPPED');
  });

  it('PRIMARY 模式按配置向飞书和 GitLab MR 回写评审结果', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const publisher = new WebhookReviewPublisher({
      feishuWebhookUrl: 'https://open.feishu.cn/hook/abc',
      gitlabBaseUrl: 'https://gitlab.example.com/',
      gitlabToken: 'glpat-demo-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await publisher.publish(buildDetail());
    expect(result.status).toBe('PUBLISHED');
    expect(result.message).toContain('feishu');
    expect(result.message).toContain('gitlab');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://open.feishu.cn/hook/abc',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://gitlab.example.com/api/v4/projects/seakoi%2Fopen-code-review/merge_requests/12/notes',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('任一外部渠道返回非 2xx 时返回 FAILED 且携带错误摘要', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 502 });
    const publisher = new WebhookReviewPublisher({
      feishuWebhookUrl: 'https://open.feishu.cn/hook/abc',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await publisher.publish(buildDetail());
    expect(result.status).toBe('FAILED');
    expect(result.message).toContain('502');
  });
});
