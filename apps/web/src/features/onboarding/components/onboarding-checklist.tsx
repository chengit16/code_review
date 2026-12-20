'use client';

import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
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
  const steps = [
    {
      title: '保存项目接入',
      done: Boolean(repo),
      description: repo
        ? `${repo.name} · ${(repo.target_branches ?? [repo.target_branch]).filter(Boolean).join('、')} · ${repo.enabled === false || repo.enabled === 0 ? '接收已暂停' : '接收已启用'}`
        : '添加仓库，可从 HTTPS 地址获取项目资料，自动识别项目身份。',
      to: connection('connection'),
      action: repo ? '核对基础接入与 Webhook' : '添加仓库',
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
        : '选择全局默认或项目指定模型，保存后测试该目标。',
      to:
        model?.complete && model.source !== 'project'
          ? '/settings?tab=model'
          : connection('review'),
      action: '配置或测试模型',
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
      to: connection('diagnosis'),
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
      to: feishuId ? '/settings?tab=feishu' : connection('connection'),
      action: hasNotification ? '测试通知通道' : '按需关联通知',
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
  const groups = [
    { title: '待完成', entries: steps.filter((step) => !known || !step.done) },
    {
      title: '已具备',
      entries: known ? steps.filter((step) => step.done) : [],
    },
  ];

  return (
    <div className="space-y-4">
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
      <Card className="grid items-center gap-5 rounded-lg p-4 md:grid-cols-2">
        <div className="grid max-w-[440px] gap-1.5">
          <label htmlFor="onboarding-repository">当前项目</label>
          <select
            className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm"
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
        <div className="space-y-1.5">
          <span
            aria-hidden="true"
            className="mr-1 text-xl font-bold text-accent"
          >
            {known ? `${complete} / ${steps.length}` : '待确认'}
          </span>
          <span className="text-muted">项目连接准备</span>
          <div
            aria-label="项目连接准备"
            aria-valuemax={steps.length}
            aria-valuemin={0}
            aria-valuenow={known ? complete : undefined}
            className="h-2 overflow-hidden rounded-full bg-secondary"
            role="progressbar"
          >
            <div
              className="h-full rounded-full bg-accent"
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
        <div className="grid items-start gap-4 pt-6 lg:grid-cols-[1.7fr_1fr]">
          <Card className="space-y-5 rounded-lg p-[18px]">
            {groups
              .filter(({ entries }) => entries.length > 0)
              .map(({ title, entries }) => (
                <section aria-label={title} key={title}>
                  <h2 className="border-b border-border pb-3 font-semibold">
                    {title}
                  </h2>
                  <ul className="divide-y divide-border">
                    {entries.map((step) => (
                      <li
                        className="flex flex-col items-start justify-between gap-3 py-3.5 md:flex-row md:items-center"
                        key={step.title}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3 className="text-sm font-semibold">
                            {step.title}
                          </h3>
                          <p className="text-sm text-muted">
                            {step.description}
                          </p>
                        </div>
                        <Button asChild className="h-10" variant="outline">
                          <Link href={step.to}>{step.action}</Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
          </Card>
          <aside className="space-y-6 lg:space-y-10">
            <Card className="space-y-3 rounded-lg p-[18px]">
              <h2 className="font-semibold">Webhook 与试跑</h2>
              <details>
                <summary className="cursor-pointer">GitLab 配置指引</summary>
                <p className="mt-2 text-sm text-muted">
                  在 GitLab 仓库 Settings → Webhooks 填入回调地址与 Secret，勾选
                  Merge request events，按需勾选 Push events。
                </p>
                <Link
                  href={connection('connection')}
                  className="mt-2 inline-block text-sm text-accent hover:underline"
                >
                  查看 Webhook 接入信息
                </Link>
              </details>
              <p className="text-sm">
                最近回调：{formatTimestamp(repo?.last_webhook_at)} · 最近任务：
                {lastJob ? (
                  <Link
                    className="text-accent hover:underline"
                    href={`/jobs/${lastJob.id}`}
                  >
                    查看 #{lastJob.id}
                  </Link>
                ) : (
                  '尚无记录'
                )}
              </p>
              <div className="flex gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-4 text-sm">
                <Info
                  aria-hidden="true"
                  className="mt-0.5 size-5 shrink-0 text-accent"
                />
                <div className="space-y-2">
                  <p className="font-medium">
                    {known && complete === steps.length
                      ? '连接准备已完成，提交一次 MR 即可验收'
                      : '请先完成上方待办项再触发试跑'}
                  </p>
                  <p>
                    触发后可在「评审任务」查看执行状态、发现列表与通知结果。
                  </p>
                </div>
              </div>
            </Card>
            <Card className="space-y-3 rounded-lg p-[18px]">
              <h2 className="font-semibold">平台配置</h2>
              <div className="flex flex-wrap gap-2">
                <Button asChild className="h-10" variant="outline">
                  <Link href="/settings?tab=model">
                    平台模型准备
                    {models.isSuccess ? `（${models.data} 个已保存）` : ''}
                  </Link>
                </Button>
                <Button asChild className="h-10" variant="outline">
                  <Link href="/settings?tab=feishu">可选通知通道</Link>
                </Button>
                <Button asChild className="h-10" variant="outline">
                  <Link href="/review-rules">共用评审规则</Link>
                </Button>
              </div>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
