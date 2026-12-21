'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, CheckCircle2, Clock } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  onboardingChecksQuery,
  onboardingEffectiveQuery,
  onboardingModelsQuery,
  onboardingRepositoriesQuery,
} from '../api/queries';

function formatTimestamp(value: string | undefined | null) {
  if (!value) return '尚无记录';
  const date = new Date(
    value.includes('T') ? value : `${value.replace(' ', 'T')}Z`,
  );
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function OnboardingChecklist() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const repositories = useQuery(onboardingRepositoriesQuery);
  const models = useQuery(onboardingModelsQuery);
  const checks = useQuery(onboardingChecksQuery);
  const requested = Number(searchParams.get('repository'));
  const repo =
    repositories.data?.find(({ id }) => id === requested) ??
    repositories.data?.[0];
  const effective = useQuery(onboardingEffectiveQuery(repo?.id));
  const model = effective.data?.model;
  const lastJob = effective.data?.latest_job;
  const feishuId = repo?.feishu_target_id ?? repo?.notification_target_id;
  const hasNotification = Boolean(feishuId || repo?.has_feishu_webhook);
  type ConnectionCheck = NonNullable<typeof checks.data>[number];

  function passed(kind: string, match: (check: ConnectionCheck) => boolean) {
    const latest = checks.data
      ?.filter((check) => check.kind === kind && match(check))
      .reduce<ConnectionCheck | undefined>(
        (current, check) =>
          !current || check.id > current.id ? check : current,
        undefined,
      );
    return latest?.status === 'passed' && latest.config_current === true;
  }

  function selectRepository(repositoryId: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('repository', repositoryId);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  const connection = (section: string) =>
    repo
      ? `/repositories?repository=${repo.id}&section=${section}`
      : '/repositories';
  const branchesText = repo
    ? (repo.target_branches ?? [repo.target_branch]).filter(Boolean).join('、')
    : '';
  const repoEnabled = repo
    ? !(repo.enabled === false || repo.enabled === 0)
    : false;
  const steps = [
    {
      title: '保存项目接入',
      done: Boolean(repo),
      description: repo
        ? `${repo.name} · ${branchesText} · ${repoEnabled ? '接收已启用' : '接收已暂停'}`
        : '添加仓库，可从 HTTPS 地址获取项目资料，自动识别项目身份。',
      to: connection('connection'),
      action: repo ? '核对接入' : '添加仓库',
    },
    {
      title: '验证当前评审模型',
      done: Boolean(
        model?.complete &&
          model.id != null &&
          passed('model', (check) => check.model_profile_id === model.id),
      ),
      description: model?.name
        ? `${model.source === 'project' ? '项目指定' : '继承全局默认'}：${model.name}。测试可能产生费用。`
        : '全局默认模型未配置。连接测试可能产生费用。',
      to: model?.complete ? '/settings?tab=model' : connection('review'),
      action: model?.complete ? '配置或测试模型' : '配置模型',
    },
    {
      title: '验证 Git 与 GitLab API',
      done: Boolean(
        repo &&
          ['git', 'gitlab'].every((kind) =>
            passed(kind, (check) => check.repository_id === repo.id),
          ),
      ),
      description:
        '只认可当前连接字段的最近测试，修改地址、分支或令牌后需重新验证。',
      to: connection('connection'),
      action: '测试项目连接',
    },
    {
      title: '通知按需配置',
      done: Boolean(
        repo &&
          (!hasNotification ||
            passed(
              'feishu',
              (check) =>
                check.repository_id === repo.id ||
                (feishuId != null && check.notification_target_id === feishuId),
            )),
      ),
      description: hasNotification
        ? '此项目选择了通知，测试已保存的目标会向真实群发送消息。'
        : '此项目未选择通知，允许跳过，以后可在基础接入中关联通道。',
      to: feishuId ? '/settings?tab=feishu' : connection('diagnosis'),
      action: hasNotification ? '测试通知通道' : '关联通知',
    },
  ];
  const states = [
    { label: '项目', query: repositories },
    { label: '模型', query: models },
    { label: '连接测试', query: checks },
    ...(repo ? [{ label: '生效配置', query: effective }] : []),
  ];
  const pending = states.some(({ query }) => query.isPending);
  const known = states.every(({ query }) => query.isSuccess);
  const complete = steps.filter((step) => step.done).length;
  const allReady = known && complete === steps.length;
  const groups = known
    ? [
        { title: '待完成', entries: steps.filter((step) => !step.done) },
        { title: '已具备', entries: steps.filter((step) => step.done) },
      ]
    : [{ title: '连接检查', entries: steps }];
  let firstPendingAssigned = false;

  return (
    <div className="space-y-4">
      <div className="flex min-h-[70px] flex-col items-start justify-between gap-3 border-b border-border pb-5 sm:flex-row">
        <h1 className="text-2xl font-bold tracking-tight">项目接入清单</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            className="h-10 rounded-md px-4 text-sm"
            variant="outline"
          >
            <Link href="/repositories">
              <ArrowLeft className="size-3.5" />
              返回项目配置
            </Link>
          </Button>
          <select
            aria-label="当前项目"
            className="h-10 min-w-[190px] rounded-md border border-input bg-surface px-3 text-sm"
            disabled={!repositories.data?.length}
            id="onboarding-repository"
            onChange={(event) => selectRepository(event.target.value)}
            value={repo?.id ?? ''}
          >
            {!repo ? <option value="">请先添加仓库</option> : null}
            {repositories.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {states
        .filter(({ query }) => query.isError)
        .map(({ label, query }) => (
          <div
            className="flex items-center gap-2 text-sm text-danger"
            key={label}
            role="alert"
          >
            无法读取{label}
            <Button
              onClick={() => void query.refetch()}
              size="sm"
              variant="outline"
            >
              重试
            </Button>
          </div>
        ))}

      {/* 顶部水平汇总条 */}
      <Card className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border-card-border px-[18px] py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <strong className="text-[15px] font-semibold text-foreground">
            {repo ? repo.name : '尚未添加仓库'}
          </strong>
          {branchesText ? (
            <span className="font-mono text-xs text-muted">{branchesText}</span>
          ) : null}
          {repo ? (
            <Badge variant={repoEnabled ? 'success' : 'secondary'}>
              {repoEnabled ? '接收已启用' : '接收已暂停'}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[13px] text-muted">接入准备</span>
          <strong
            className={cn(
              'text-lg font-bold tabular-nums',
              allReady ? 'text-foreground' : 'text-accent',
            )}
          >
            {known ? `${complete} / ${steps.length}` : '待确认'}
          </strong>
          <div
            aria-label="项目连接准备"
            aria-valuemax={steps.length}
            aria-valuemin={0}
            aria-valuenow={known ? complete : undefined}
            className="h-2 w-[136px] overflow-hidden rounded-full bg-secondary"
            role="progressbar"
          >
            <div
              className={cn(
                'h-full rounded-full transition-all',
                allReady ? 'bg-[#52c41a]' : 'bg-accent',
              )}
              style={{
                width: known ? `${(complete / steps.length) * 100}%` : '0%',
              }}
            />
          </div>
        </div>
      </Card>

      {pending ? (
        <Skeleton className="h-36" />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
          <Card className="space-y-5 rounded-xl border-card-border p-[18px]">
            {groups
              .filter(({ entries }) => entries.length > 0)
              .map(({ title, entries }) => (
                <section aria-label={title} key={title}>
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <h2 className="font-semibold">{title}</h2>
                    <span className="text-[12.5px] text-muted tabular-nums">
                      {entries.length} 项
                    </span>
                  </div>
                  <ul className="divide-y divide-border">
                    {entries.map((step) => {
                      const isDone = known && step.done;
                      const isFirstPending = !isDone && !firstPendingAssigned;
                      if (isFirstPending) firstPendingAssigned = true;
                      return (
                        <li
                          className="flex flex-col items-start justify-between gap-3 py-3.5 md:flex-row md:items-center"
                          key={step.title}
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            {isDone ? (
                              <CheckCircle2
                                aria-hidden="true"
                                className="mt-0.5 size-[18px] shrink-0 text-[#22c55e]"
                              />
                            ) : (
                              <Clock
                                aria-hidden="true"
                                className="mt-0.5 size-[18px] shrink-0 text-[#d97706]"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <h3 className="text-sm font-semibold">
                                {step.title}
                              </h3>
                              <p className="text-[13px] text-muted">
                                {step.description}
                              </p>
                            </div>
                          </div>
                          {isDone ? (
                            <Link
                              className="shrink-0 text-[13px] font-medium text-accent hover:underline"
                              href={step.to}
                            >
                              {step.action} ›
                            </Link>
                          ) : (
                            <Button
                              asChild
                              className="h-9 shrink-0 rounded-md px-3.5 text-[13px]"
                              size="sm"
                              variant={isFirstPending ? 'primary' : 'outline'}
                            >
                              <Link href={step.to}>{step.action}</Link>
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
          </Card>
          <aside className="space-y-3.5">
            <Card className="space-y-3.5 rounded-xl border-card-border p-[18px]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Webhook 与试跑</h2>
                <Badge variant={allReady ? 'success' : 'warning'}>
                  {allReady ? '已就绪' : '准备中'}
                </Badge>
              </div>
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">最近回调</dt>
                  <dd className="font-medium text-foreground tabular-nums">
                    {formatTimestamp(repo?.last_webhook_at)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">最近任务</dt>
                  <dd className="font-medium">
                    {lastJob ? (
                      <Link
                        className="text-accent hover:underline"
                        href={`/jobs/${lastJob.id}`}
                      >
                        #{lastJob.id}
                        {lastJob.status ? ` · ${lastJob.status}` : ''} ›
                      </Link>
                    ) : (
                      <span className="text-muted">尚无记录</span>
                    )}
                  </dd>
                </div>
              </dl>
              <p className="border-t border-border pt-3 text-[12.5px] leading-relaxed text-muted">
                {allReady
                  ? '连接准备已完成，提交一次 MR 即可验收。触发后可在「评审任务」查看执行状态、发现列表与通知结果。'
                  : '完成模型和项目连接验证后，在 GitLab 配置 Webhook，再通过 MR 验证评审结果。'}
              </p>
              <details className="text-[13px]">
                <summary className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-accent">
                  <BookOpen aria-hidden="true" className="size-3.5" />
                  <span>查看配置指引</span>
                </summary>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  在 GitLab 仓库 Settings → Webhooks 填入回调地址与 Secret，勾选
                  Merge request events，按需勾选 Push events。
                </p>
                <Link
                  className="mt-2 inline-block text-xs text-accent hover:underline"
                  href={connection('connection')}
                >
                  查看 Webhook 接入信息 ›
                </Link>
              </details>
            </Card>
            <Card className="space-y-3 rounded-xl border-card-border p-[18px]">
              <h2 className="font-semibold">平台配置</h2>
              <dl className="divide-y divide-border text-[13px]">
                <div className="flex items-center justify-between gap-2 py-2 first:pt-0">
                  <dt className="text-muted">已保存模型</dt>
                  <dd>
                    <Link
                      className="font-medium text-accent hover:underline tabular-nums"
                      href="/settings?tab=model"
                    >
                      {models.isSuccess ? `${models.data} 个 ›` : '查看模型 ›'}
                    </Link>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2">
                  <dt className="text-muted">共用评审规则</dt>
                  <dd>
                    <Link
                      className="font-medium text-accent hover:underline"
                      href="/review-rules"
                    >
                      查看规则 ›
                    </Link>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2 last:pb-0">
                  <dt className="text-muted">通知通道</dt>
                  <dd>
                    <Link
                      className="font-medium text-accent hover:underline"
                      href="/settings?tab=feishu"
                    >
                      查看通道 ›
                    </Link>
                  </dd>
                </div>
              </dl>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
