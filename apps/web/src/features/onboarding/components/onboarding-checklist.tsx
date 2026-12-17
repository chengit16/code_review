'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, ExternalLink, KeyRound } from 'lucide-react';
import Link from 'next/link';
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

/** 项目接入四步向导：只读事实核查卡片（检验最新配置 config_current，避免误触发计费或群消息）。 */
export function OnboardingChecklist() {
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reposQuery = useQuery({
    queryKey: ['onboarding', 'repositories'],
    queryFn: async () => {
      const { data, error } = await listRepositoriesApiRepositoriesGet({
        client: legacyApiClient,
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data as Array<{ id: number; name: string; webhook_url?: string }>;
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

  const repoIdNum =
    selectedRepoId && /^\d+$/.test(selectedRepoId)
      ? Number(selectedRepoId)
      : (reposQuery.data?.[0]?.id ?? 0);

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

  const repos = reposQuery.data ?? [];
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

  const step1Done = repos.length > 0;
  const step2Done =
    Boolean(revealedToken) || readiness?.webhook_configured === true;
  const step3Done = CHECK_KINDS.every((item) => {
    const latest = latestByKind.get(item.kind);
    const st = String(latest?.status ?? '');
    const passed = st === 'passed' || st === 'ok' || st === 'succeeded';
    const isCurrent = latest?.config_current !== false;
    return passed && isCurrent;
  });
  const step4Done = readiness?.status === 'ready';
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
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-base">项目接入四步清单</CardTitle>
            <p className="mt-0.5 text-xs text-muted">
              已完成 {completedCount} / 4 步，支持实时诊断连接状态
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="选择验收项目"
              className="h-9 rounded-lg border border-input bg-surface px-3 text-xs"
              onChange={(e) => {
                setSelectedRepoId(e.target.value);
                setRevealedToken(null);
              }}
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
            <Button asChild size="sm" variant="outline">
              <Link href="/repositories">前往项目配置</Link>
            </Button>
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center gap-2 pb-2">
            {step1Done ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : (
              <Circle className="size-4 text-muted" />
            )}
            <CardTitle className="text-sm">1. 注册 GitLab 项目与凭据</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted">
            <p>
              在「项目配置」中填入 GitLab 仓库路径与 Access Token（需要 read_api
              / api 权限以拉取 diff 和回写门禁状态）。
            </p>
            <Button asChild size="sm" variant="outline">
              <Link href="/repositories">管理项目列表</Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center gap-2 pb-2">
            {step2Done ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : (
              <Circle className="size-4 text-muted" />
            )}
            <CardTitle className="text-sm">2. 配置 GitLab Webhook</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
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
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-2">
              {step3Done ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : (
                <Circle className="size-4 text-muted" />
              )}
              <CardTitle className="text-sm">3. 四项连通性事实核查</CardTitle>
            </div>
            {repoIdNum ? (
              <Button asChild size="sm" variant="outline">
                <Link
                  href={`/repositories?repository=${repoIdNum}&section=diagnostics`}
                >
                  前往项目诊断触发检测
                  <ExternalLink className="ml-1 size-3.5" />
                </Link>
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CHECK_KINDS.map((item) => {
              const latest = latestByKind.get(item.kind);
              const status = String(latest?.status ?? '未检测');
              const isPassed =
                status === 'passed' ||
                status === 'ok' ||
                status === 'succeeded';
              const isStale =
                Boolean(latest) && latest?.config_current === false;
              const targetHref =
                item.kind === 'model'
                  ? '/settings?tab=models'
                  : item.kind === 'feishu'
                    ? '/settings?tab=feishu'
                    : repoIdNum
                      ? `/repositories?repository=${repoIdNum}&section=diagnostics`
                      : '/repositories';
              return (
                <div
                  className="space-y-2 rounded-lg border border-border p-3 text-xs"
                  key={item.kind}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {item.label}
                    </span>
                    <Badge
                      variant={
                        isStale
                          ? 'warning'
                          : isPassed
                            ? 'success'
                            : status === 'failed'
                              ? 'destructive'
                              : 'secondary'
                      }
                    >
                      {isStale
                        ? '配置已变更待复检'
                        : isPassed
                          ? '已通过'
                          : status === 'failed'
                            ? '失败'
                            : status}
                    </Badge>
                  </div>
                  {latest?.message || latest?.error ? (
                    <p className="line-clamp-2 text-[11px] text-muted">
                      {String(latest.message ?? latest.error)}
                    </p>
                  ) : (
                    <p className="text-[11px] text-muted">
                      只读核查最新配置诊断记录，请前往对应配置页确认后触发。
                    </p>
                  )}
                  <Button asChild size="sm" variant="outline">
                    <Link href={targetHref}>前往核验</Link>
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
