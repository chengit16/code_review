'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  KeyRound,
  Settings,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { CopyButton } from '@/components/shared/copy-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { legacyApiClient, legacyFetchNoStoreJson } from '@/lib/legacy-api';
import {
  listConnectionChecksApiConnectionChecksGet,
  listRepositoriesApiRepositoriesGet,
  repositoryReadinessApiRepositoryReadinessGet,
  serviceAddressesApiServiceAddressesGet,
} from '@/lib/legacy-api-client';

const CHECK_KINDS = [
  { kind: 'git', label: 'Git 仓库拉取' },
  { kind: 'gitlab', label: 'GitLab API 权限' },
  { kind: 'model', label: '评审模型连通性' },
  { kind: 'feishu', label: '飞书通知通道' },
] as const;

interface OnboardingRepo {
  id: number;
  name: string;
  webhook_url?: string;
  feishu_target_id?: number | null;
  notification_target_id?: number | null;
  feishu_webhook?: string | null;
  feishu_webhook_configured?: boolean;
  last_webhook_at?: string | null;
}

/** 项目接入清单：平台前置准备入口、?repository= URL 同步、四项只读事实核查（飞书未配置自动放行）与 Webhook 试跑卡片。 */
export function OnboardingChecklist() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reposQuery = useQuery({
    queryKey: ['onboarding', 'repositories'],
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client: legacyApiClient,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as unknown as OnboardingRepo[];
    },
    retry: false,
  });

  const addressesQuery = useQuery({
    queryKey: ['onboarding', 'service-addresses'],
    queryFn: async () => {
      const { data, error } = await serviceAddressesApiServiceAddressesGet({
        client: legacyApiClient,
      });
      if (error !== undefined || !data) return null;
      return data as Record<string, unknown>;
    },
    retry: false,
  });

  const readinessQuery = useQuery({
    queryKey: ['onboarding', 'readiness'],
    queryFn: async () => {
      const { data, error } =
        await repositoryReadinessApiRepositoryReadinessGet({
          client: legacyApiClient,
        });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<Record<string, unknown>>;
    },
    refetchInterval: 10_000,
    retry: false,
  });

  const repos = reposQuery.data ?? [];
  const urlRepoParam = searchParams.get('repository') ?? '';
  const repoIdNum =
    urlRepoParam && /^\d+$/.test(urlRepoParam)
      ? Number(urlRepoParam)
      : (repos[0]?.id ?? 0);

  const checksQuery = useQuery({
    queryKey: ['onboarding', 'checks', String(repoIdNum)],
    enabled: repoIdNum > 0,
    queryFn: async () => {
      const { data, error } = await listConnectionChecksApiConnectionChecksGet({
        client: legacyApiClient,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return (data as Array<Record<string, unknown>>).filter(
        (item) =>
          item.repository_id == null ||
          Number(item.repository_id) === repoIdNum,
      );
    },
    refetchInterval: 10_000,
    retry: false,
  });

  function selectRepository(nextId: string) {
    setRevealedToken(null);
    const next = new URLSearchParams(searchParams.toString());
    if (nextId) next.set('repository', nextId);
    else next.delete('repository');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const activeRepo = repos.find((r) => r.id === repoIdNum);
  const webhookUrl = String(
    activeRepo?.webhook_url ??
      addressesQuery.data?.webhook_url ??
      addressesQuery.data?.gitlab_webhook_url ??
      'http://127.0.0.1:8781/webhooks/gitlab',
  );

  const readiness = readinessQuery.data?.find(
    (row) => Number(row.repository_id ?? row.id) === repoIdNum,
  );
  const checks = checksQuery.data ?? [];
  const latestByKind = new Map<string, Record<string, unknown>>();
  for (const item of checks) {
    const k = String(item.kind ?? '');
    if (k && !latestByKind.has(k)) latestByKind.set(k, item);
  }

  const hasFeishuConfigured = Boolean(
    activeRepo?.feishu_target_id ||
      activeRepo?.notification_target_id ||
      activeRepo?.feishu_webhook ||
      activeRepo?.feishu_webhook_configured,
  );
  const lastWebhookAt = String(
    activeRepo?.last_webhook_at ?? readiness?.last_webhook_at ?? '',
  );
  const latestJobId = readiness?.latest_job_id
    ? Number(readiness.latest_job_id)
    : null;

  const step1Done = repos.length > 0;
  const step2Done =
    Boolean(revealedToken) ||
    Boolean(lastWebhookAt) ||
    readiness?.webhook_configured === true;
  const step3Done = CHECK_KINDS.every((item) => {
    if (item.kind === 'feishu' && !hasFeishuConfigured) return true;
    const latest = latestByKind.get(item.kind);
    const st = String(latest?.status ?? '');
    const passed = st === 'passed' || st === 'ok' || st === 'succeeded';
    const isCurrent = latest?.config_current !== false;
    return passed && isCurrent;
  });
  const step4Done = readiness?.status === 'ready' || Boolean(latestJobId);
  const completedCount = [step1Done, step2Done, step3Done, step4Done].filter(
    Boolean,
  ).length;

  async function revealSecret() {
    if (!repoIdNum) return;
    setErrorMsg(null);
    try {
      const res = await legacyFetchNoStoreJson<{
        webhook_token?: string;
        token?: string;
      }>(`/api/repositories/${repoIdNum}/webhook-token`);
      setRevealedToken(res.webhook_token ?? res.token ?? '未配置');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '获取 Webhook 令牌失败');
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶部 3 项平台前置准备入口 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-4">
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-foreground">
                1. 配置全局评审模型
              </div>
              <div className="text-muted">配置默认推理模型并验证 API 连通</div>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/settings?tab=models">
                <Settings className="mr-1 size-3.5" />
                模型设置
              </Link>
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-4">
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-foreground">
                2. 配置飞书通知群（可选）
              </div>
              <div className="text-muted">绑定群机器人以接收评审卡片通知</div>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/settings?tab=feishu">
                <Settings className="mr-1 size-3.5" />
                飞书配置
              </Link>
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-4">
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-foreground">
                3. 注册 GitLab 项目
              </div>
              <div className="text-muted">
                录入项目地址、Access Token 与分支
              </div>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/repositories">项目配置</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* 验收项目选择与总进度 */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-base">单项目接入验收进度</CardTitle>
            <p className="mt-0.5 text-xs text-muted">
              已完成 {completedCount} / 4
              步（只读核查最新配置诊断记录，不误触发计费或群消息）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="选择验收项目"
              className="h-9 rounded-lg border border-input bg-surface px-3 text-xs"
              onChange={(e) => selectRepository(e.target.value)}
              value={String(repoIdNum || '')}
            >
              {repos.length === 0 ? (
                <option value="">尚未新增项目</option>
              ) : null}
              {repos.map((repo) => (
                <option key={repo.id} value={String(repo.id)}>
                  {repo.name}
                </option>
              ))}
            </select>
            {repoIdNum ? (
              <Button asChild size="sm" variant="outline">
                <Link
                  href={`/repositories?repository=${repoIdNum}&section=connection`}
                >
                  编辑该项目
                </Link>
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full bg-accent transition-all"
              style={{ width: `${(completedCount / 4) * 100}%` }}
            />
          </div>
        </CardContent>
      </Card>

      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 四项连通性只读事实核查 */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            {step3Done ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : (
              <Circle className="size-4 text-muted" />
            )}
            <CardTitle className="text-sm">四项连通性事实核查</CardTitle>
          </div>
          {repoIdNum ? (
            <Button asChild size="sm" variant="outline">
              <Link
                href={`/repositories?repository=${repoIdNum}&section=diagnosis`}
              >
                前往项目诊断触发检测
                <ExternalLink className="ml-1 size-3.5" />
              </Link>
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CHECK_KINDS.map((item) => {
            const feishuSkipped =
              item.kind === 'feishu' && !hasFeishuConfigured;
            const latest = latestByKind.get(item.kind);
            const status = String(latest?.status ?? '未检测');
            const isPassed =
              feishuSkipped ||
              status === 'passed' ||
              status === 'ok' ||
              status === 'succeeded';
            const isStale =
              !feishuSkipped &&
              Boolean(latest) &&
              latest?.config_current === false;
            const targetHref =
              item.kind === 'model'
                ? '/settings?tab=models'
                : item.kind === 'feishu'
                  ? '/settings?tab=feishu'
                  : repoIdNum
                    ? `/repositories?repository=${repoIdNum}&section=diagnosis`
                    : '/repositories';
            return (
              <div
                className="flex flex-col justify-between space-y-2 rounded-lg border border-border p-3 text-xs"
                key={item.kind}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {item.label}
                    </span>
                    <Badge
                      variant={
                        feishuSkipped
                          ? 'success'
                          : isStale
                            ? 'warning'
                            : isPassed
                              ? 'success'
                              : status === 'failed'
                                ? 'destructive'
                                : 'secondary'
                      }
                    >
                      {feishuSkipped
                        ? '未配置（可选放行）'
                        : isStale
                          ? '配置变更待复检'
                          : isPassed
                            ? '已通过'
                            : status === 'failed'
                              ? '失败'
                              : status}
                    </Badge>
                  </div>
                  {feishuSkipped ? (
                    <p className="text-[11px] text-muted">
                      该项目未绑定飞书通知群，不影响代码评审主链路。
                    </p>
                  ) : latest?.message || latest?.error ? (
                    <p className="line-clamp-2 text-[11px] text-muted">
                      {String(latest.message ?? latest.error)}
                    </p>
                  ) : (
                    <p className="text-[11px] text-muted">
                      只读核查最新配置诊断记录，请前往对应配置页确认后触发。
                    </p>
                  )}
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={targetHref}>前往核验</Link>
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* 底部：配置 GitLab Webhook 并试跑 */}
      <Card>
        <CardHeader className="flex flex-row items-center gap-2 pb-2">
          {step2Done && step4Done ? (
            <CheckCircle2 className="size-4 text-success" />
          ) : (
            <Circle className="size-4 text-muted" />
          )}
          <CardTitle className="text-sm">配置 GitLab Webhook 并试跑</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">Webhook URL：</span>
            <code className="break-all rounded bg-secondary px-2 py-0.5 font-mono text-[11px]">
              {webhookUrl}
            </code>
            <CopyButton label="复制地址" value={webhookUrl} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={!repoIdNum}
              onClick={() => void revealSecret()}
              size="sm"
              variant="outline"
            >
              <KeyRound className="mr-1 size-3.5" />
              获取 Secret Token
            </Button>
            {revealedToken ? (
              <>
                <code className="rounded bg-secondary px-2 py-0.5 font-mono text-[11px]">
                  {revealedToken}
                </code>
                <CopyButton label="复制令牌" value={revealedToken} />
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/15 px-3 py-2">
            <div className="space-y-0.5">
              <div className="text-muted">最近一次 Webhook 到达时间</div>
              <div className="font-medium text-foreground">
                {lastWebhookAt || '尚未收到该项目的 Webhook 事件'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {latestJobId ? (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/jobs/${latestJobId}`}>
                    查看最新评审任务 #{latestJobId}
                  </Link>
                </Button>
              ) : null}
              {repoIdNum ? (
                <Button asChild size="sm">
                  <Link href={`/jobs?repository=${repoIdNum}`}>
                    前往任务页试跑 / 补触发 MR
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
