import { Inject, Injectable, Optional } from '@nestjs/common';
import { env } from '../../../config/env';
import type { AgentReviewDetailProps } from '../domain/agent-review-run.entity';
import type {
  ReviewPublisher,
  ReviewPublishResult,
} from '../domain/review-publisher.port';

export const PUBLISHER_OPTIONS = Symbol('PUBLISHER_OPTIONS');

export interface WebhookPublisherOptions {
  feishuWebhookUrl?: string | undefined;
  gitlabBaseUrl?: string | undefined;
  gitlabToken?: string | undefined;
  fetchImpl?: typeof fetch;
}

function buildMarkdownReport(detail: AgentReviewDetailProps): string {
  const header = [
    `### Mastra 自动代码评审结果（${detail.repositoryPath}）`,
    `- 提交：\`${detail.commitSha.slice(0, 10)}\`${detail.mrIid === null ? '' : ` · MR !${detail.mrIid}`}`,
    `- 模型：${detail.modelUsed ?? '-'} · Findings：${detail.findings.length} 条`,
    detail.summary ? `- 摘要：${detail.summary}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  if (detail.findings.length === 0) {
    return `${header}\n\n未发现需阻断或重点修复的问题。`;
  }

  const lines = detail.findings.slice(0, 10).map((item, idx) => {
    const loc =
      item.lineStart === null
        ? item.filePath
        : `${item.filePath}:${item.lineStart}`;
    return `${idx + 1}. **[${item.severity}]** \`${loc}\` — ${item.title}\n   ${item.description}`;
  });
  return `${header}\n\n${lines.join('\n')}`;
}

/**
 * 飞书 / GitLab MR 结果回写实现：
 * - SHADOW 模式严禁外发，直接返回 SKIPPED；
 * - PRIMARY 模式按已配置目标并行回写，任何外发错误捕获并标记 FAILED，不影响评审成功状态。
 */
@Injectable()
export class WebhookReviewPublisher implements ReviewPublisher {
  private readonly feishuWebhookUrl: string | undefined;
  private readonly gitlabBaseUrl: string | undefined;
  private readonly gitlabToken: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(
    @Optional()
    @Inject(PUBLISHER_OPTIONS)
    options?: WebhookPublisherOptions,
  ) {
    this.feishuWebhookUrl =
      options?.feishuWebhookUrl ?? env.MASTRA_FEISHU_WEBHOOK_URL;
    this.gitlabBaseUrl = (
      options?.gitlabBaseUrl ?? env.MASTRA_GITLAB_BASE_URL
    )?.replace(/\/+$/, '');
    this.gitlabToken = options?.gitlabToken ?? env.MASTRA_GITLAB_TOKEN;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async publish(detail: AgentReviewDetailProps): Promise<ReviewPublishResult> {
    if (detail.mode !== 'PRIMARY') {
      return { status: 'SKIPPED', message: 'SHADOW 模式不触发外部回写' };
    }

    const targets: Array<{ name: string; run: () => Promise<void> }> = [];
    const markdown = buildMarkdownReport(detail);

    if (this.feishuWebhookUrl !== undefined) {
      const url = this.feishuWebhookUrl;
      targets.push({
        name: 'feishu',
        run: async () => {
          const resp = await this.fetchImpl(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              msg_type: 'text',
              content: { text: markdown },
            }),
            signal: AbortSignal.timeout(5_000),
          });
          if (!resp.ok) {
            throw new Error(`飞书回写返回 HTTP ${resp.status}`);
          }
        },
      });
    }

    if (
      this.gitlabBaseUrl !== undefined &&
      this.gitlabToken !== undefined &&
      detail.mrIid !== null
    ) {
      const encoded = encodeURIComponent(detail.repositoryPath);
      const url = `${this.gitlabBaseUrl}/api/v4/projects/${encoded}/merge_requests/${detail.mrIid}/notes`;
      const token = this.gitlabToken;
      targets.push({
        name: 'gitlab',
        run: async () => {
          const resp = await this.fetchImpl(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'PRIVATE-TOKEN': token,
            },
            body: JSON.stringify({ body: markdown }),
            signal: AbortSignal.timeout(5_000),
          });
          if (!resp.ok) {
            throw new Error(`GitLab MR 评论返回 HTTP ${resp.status}`);
          }
        },
      });
    }

    if (targets.length === 0) {
      return { status: 'SKIPPED', message: '未配置外部回写目标' };
    }

    const failures: string[] = [];
    for (const target of targets) {
      try {
        await target.run();
      } catch (error: unknown) {
        failures.push(
          `${target.name}: ${error instanceof Error ? error.message : '回写失败'}`,
        );
      }
    }

    if (failures.length > 0) {
      return {
        status: 'FAILED',
        message: failures.join('; ').slice(0, 500),
      };
    }

    return {
      status: 'PUBLISHED',
      message: `已回写: ${targets.map((t) => t.name).join(', ')}`,
    };
  }
}
