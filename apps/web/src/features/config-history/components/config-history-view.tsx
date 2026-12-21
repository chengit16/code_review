'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { ListPagination } from '@/components/shared/list-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  configHistorySearchApiConfigHistorySearchGet,
  listModelProfilesApiModelProfilesGet,
  listNotificationTargetsApiNotificationTargetsGet,
  listRepositoriesApiRepositoriesGet,
  restoreConfigurationApiConfigHistoryKindObjectIdRevisionIdRestorePost,
} from '@/lib/legacy-api-client';

type ConfigKind = 'repository' | 'notification_target' | 'model_profile';
type ConfigAction = '' | 'baseline' | 'created' | 'updated' | 'deleted';

const KIND_OPTIONS: Array<{ value: ConfigKind; label: string }> = [
  { value: 'repository', label: '项目配置' },
  { value: 'notification_target', label: '飞书配置' },
  { value: 'model_profile', label: '评审模型' },
];

const ACTION_LABELS: Record<string, string> = {
  baseline: '初始版本',
  created: '新增',
  updated: '修改',
  deleted: '删除',
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function dateInputValue(value: string) {
  if (DATE_ONLY.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

function dateQueryValue(value: string, field: 'since' | 'until') {
  if (!DATE_ONLY.test(value)) return value;
  // 服务端已将结束分钟计入区间，传入当天的最后一分钟即可。
  const time = field === 'since' ? '00:00:00' : '23:59:00';
  const date = new Date(`${value}T${time}`);
  return Number.isNaN(date.getTime()) ||
    dateInputValue(date.toISOString()) !== value
    ? ''
    : date.toISOString();
}

interface ConfigChangeEntry {
  field: string;
  before?: unknown;
  after?: unknown;
  secret?: boolean;
}

const FIELD_LABELS: Record<string, string> = {
  name: '名称',
  project_id: '项目 ID',
  path_with_namespace: '项目路径',
  auth_kind: '认证方式',
  webhook_id: 'Webhook ID',
  webhook_secret: 'Webhook 密钥',
  gitlab_token_ciphertext: 'GitLab Token',
  feishu_target_id: '飞书通道',
  feishu_webhook: '仓库飞书地址',
  enable_merge_requests: '接收 MR',
  enable_default_branch_pushes: '接收默认分支 Push',
  webhook_ciphertext: '飞书地址',
  signing_secret_ciphertext: '签名密钥',
  provider: 'Provider',
  model: '模型',
  base_url: '接口地址',
  api_key_ciphertext: 'API Key',
  reasoning_effort: '推理强度',
  price_currency: '计费币种',
  input_price_per_million: '输入单价',
  output_price_per_million: '输出单价',
  gitlab_url: 'GitLab 地址',
  remote_url: '仓库地址',
  target_branch: '目标分支',
  target_branches: '目标分支',
  enabled: '启用',
};

const PRIMARY_FIELDS = [
  'name',
  'project_id',
  'target_branches',
  'target_branch',
  'enabled',
];

function sortConfigChanges(changes: ConfigChangeEntry[]): ConfigChangeEntry[] {
  const hasTargetBranches = changes.some((c) => c.field === 'target_branches');
  return [...changes].sort((a, b) => {
    const rank = (field: string) => {
      if (field === 'target_branch' && hasTargetBranches) return 99;
      const idx = PRIMARY_FIELDS.indexOf(field);
      return idx === -1 ? 50 : idx;
    };
    return rank(a.field) - rank(b.field);
  });
}

function formatFieldLabel(field: string, hasTargetBranches: boolean): string {
  if (field === 'target_branch' && hasTargetBranches) {
    return '目标分支（旧字段）';
  }
  return FIELD_LABELS[field] ?? field;
}

function revisionId(row: Record<string, unknown> | undefined) {
  return Number(row?.revision_id ?? row?.id ?? 0);
}

function changesOf(row: Record<string, unknown> | undefined) {
  return Array.isArray(row?.changes)
    ? (row.changes as ConfigChangeEntry[])
    : [];
}

function formatTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(
    value.includes('T') ? value : `${value.replace(' ', 'T')}Z`,
  );
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '未设置';
  if (typeof value === 'boolean') return value ? '已启用' : '已关闭';
  if (Array.isArray(value)) {
    return value.length === 0 ? '无' : value.map(String).join('、');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** 配置历史与安全恢复视图：URL 同步筛选、命名对象下拉、逐字段脱敏 Diff 抽屉与已删对象恢复守卫。 */
export function ConfigHistoryView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const session = useWorkspaceSession();
  const dateId = useId();

  const rawKind = searchParams.get('kind');
  const kind: ConfigKind =
    rawKind === 'notification_target' || rawKind === 'model_profile'
      ? rawKind
      : 'repository';
  const objectIdParam = searchParams.get('object_id') ?? 'all';
  const actionParam = (searchParams.get('action') ?? '') as ConfigAction;
  const sinceParam = searchParams.get('since') ?? '';
  const untilParam = searchParams.get('until') ?? '';
  const rawPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawSize = Number(searchParams.get('page_size'));
  const pageSize = [25, 50, 100].includes(rawSize) ? rawSize : 25;

  const [selectedRevision, setSelectedRevision] = useState<number | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showAllFields, setShowAllFields] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{
    kind: ConfigKind;
    objectId: number;
    objectName: string;
    revisionId: number;
  } | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const objectsQuery = useQuery({
    queryKey: ['config-history-objects', kind],
    queryFn: async () => {
      let raw: unknown = [];
      if (kind === 'repository') {
        const res = await listRepositoriesApiRepositoriesGet({
          client: legacyApiClient,
        });
        if (res.error !== undefined) throw res.error;
        raw = res.data;
      } else if (kind === 'notification_target') {
        const res = await listNotificationTargetsApiNotificationTargetsGet({
          client: legacyApiClient,
        });
        if (res.error !== undefined) throw res.error;
        raw = res.data;
      } else {
        const res = await listModelProfilesApiModelProfilesGet({
          client: legacyApiClient,
        });
        if (res.error !== undefined) throw res.error;
        raw = res.data;
      }
      if (!Array.isArray(raw)) return [] as Array<{ id: number; name: string }>;
      return (raw as Array<Record<string, unknown>>)
        .filter((item) => typeof item.id === 'number')
        .map((item) => ({
          id: Number(item.id),
          name: String(item.name ?? `对象 #${String(item.id)}`),
        }));
    },
    retry: false,
  });

  const historyQuery = useQuery({
    queryKey: [
      'config-history',
      kind,
      objectIdParam,
      actionParam,
      sinceParam,
      untilParam,
      page,
      pageSize,
    ],
    queryFn: async ({ signal }) => {
      const since = dateQueryValue(sinceParam, 'since');
      const until = dateQueryValue(untilParam, 'until');
      const { data, error } =
        await configHistorySearchApiConfigHistorySearchGet({
          client: legacyApiClient,
          signal,
          query: {
            kind,
            ...(actionParam ? { action: actionParam } : {}),
            ...(objectIdParam !== 'all' && /^\d+$/.test(objectIdParam)
              ? { object_id: Number(objectIdParam) }
              : {}),
            ...(since ? { since } : {}),
            ...(until ? { until } : {}),
            page,
            page_size: pageSize,
          },
        });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('无法读取配置历史');
      }
      const record = data as Record<string, unknown>;
      const items = Array.isArray(record.items)
        ? (record.items as Array<Record<string, unknown>>)
        : [];
      return { items, total: Number(record.total ?? items.length) };
    },
    retry: false,
  });

  const restoreMutation = useMutation({
    mutationFn: async (input: {
      kind: ConfigKind;
      objectId: number;
      revisionId: number;
    }) => {
      const { data, error } =
        await restoreConfigurationApiConfigHistoryKindObjectIdRevisionIdRestorePost(
          {
            client: legacyApiClient,
            path: {
              kind: input.kind,
              object_id: input.objectId,
              revision_id: input.revisionId,
            },
          },
        );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['config-history'] });
      void queryClient.invalidateQueries({
        queryKey: ['config-history-objects'],
      });
    },
  });

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(window.location.search);
    if (value && value !== 'all') next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    if (key === 'kind') next.delete('object_id');
    setSelectedRevision(null);
    setNotice(null);
    const qs = next.toString();
    window.history.pushState(null, '', qs ? `${pathname}?${qs}` : pathname);
  }

  function handleDateChange(field: 'since' | 'until', value: string) {
    const params = new URLSearchParams(window.location.search);
    const nextSince =
      field === 'since' ? value : dateInputValue(params.get('since') ?? '');
    const nextUntil =
      field === 'until' ? value : dateInputValue(params.get('until') ?? '');
    if (nextSince && nextUntil && nextSince > nextUntil) {
      setDateError('创建日期起始不能晚于结束');
      return;
    }
    setDateError(null);
    updateParam(field, dateQueryValue(value, field));
  }

  function handleReset() {
    setSelectedRevision(null);
    setNotice(null);
    setDateError(null);
    window.history.pushState(null, '', `${pathname}?kind=${kind}`);
  }

  async function confirmRestore() {
    if (!restoreTarget) return;
    const target = restoreTarget;
    setRestoreTarget(null);
    setNotice(null);
    setErrorMsg(null);
    try {
      await restoreMutation.mutateAsync(target);
      setNotice('配置内容已恢复，请重新核对外部连接');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复配置版本失败');
    }
  }

  const objects = objectsQuery.data ?? [];
  const items = historyQuery.data?.items ?? [];
  const total = historyQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const paginationDisabled =
    !historyQuery.isSuccess ||
    historyQuery.isFetching ||
    restoreMutation.isPending;
  useEffect(() => {
    if (!historyQuery.isSuccess || page <= totalPages) return;
    const next = new URLSearchParams(window.location.search);
    if (next.toString() !== searchParams.toString()) return;
    next.set('page', String(totalPages));
    window.history.replaceState(null, '', `${pathname}?${next.toString()}`);
  }, [historyQuery.isSuccess, page, pathname, searchParams, totalPages]);
  const detailRow =
    items.find((row) => revisionId(row) === selectedRevision) ?? items[0];
  const detailChanges = sortConfigChanges(changesOf(detailRow));
  const hasTargetBranchesInDiff = detailChanges.some(
    (c) => c.field === 'target_branches',
  );
  const visibleDiffChanges = showAllFields
    ? detailChanges
    : detailChanges.slice(0, 4);
  const hiddenDiffCount = Math.max(0, detailChanges.length - 4);
  const detailObjectId = Number(detailRow?.object_id ?? 0);
  const canRestore = Boolean(detailRow?.restorable) && session.canEdit;
  const blockReason = !objectsQuery.isSuccess
    ? '状态待确认'
    : !objects.some((object) => object.id === detailObjectId)
      ? '对象已删除'
      : '';

  function selectRevision(id: number) {
    setSelectedRevision(id);
    setShowAllFields(false);
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setMobileDrawerOpen(true);
    }
  }

  function objectName(row: Record<string, unknown>) {
    const id = Number(row.object_id ?? 0);
    return (
      objects.find((item) => item.id === id)?.name ??
      (objectsQuery.isSuccess
        ? `已删除对象 #${id}`
        : `对象 #${id} · 名称待确认`)
    );
  }

  const activeChips: Array<{ key: string; label: string; value: string }> = [
    ...(actionParam
      ? [
          {
            key: 'action',
            label: '动作',
            value: ACTION_LABELS[actionParam] ?? actionParam,
          },
        ]
      : []),
    ...(sinceParam
      ? [{ key: 'since', label: '起始', value: dateInputValue(sinceParam) }]
      : []),
    ...(untilParam
      ? [{ key: 'until', label: '结束', value: dateInputValue(untilParam) }]
      : []),
  ];

  return (
    <div className="space-y-4">
      {notice ? (
        <div
          className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
          role="status"
        >
          {notice}
        </div>
      ) : null}
      {dateError ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {dateError}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {errorMsg}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">配置历史</h1>
        <Link className="text-sm hover:underline" href="/operations">
          返回运行监控
        </Link>
      </div>
      <Card className="p-4">
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="配置类型"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              disabled={restoreMutation.isPending}
              onChange={(e) => updateParam('kind', e.target.value)}
              value={kind}
            >
              {KIND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="配置对象"
              className="h-9 max-w-52 rounded-lg border border-input bg-surface px-2.5 text-xs"
              disabled={restoreMutation.isPending}
              onChange={(e) => updateParam('object_id', e.target.value)}
              value={objectIdParam}
            >
              <option value="all">全部对象</option>
              {objects.map((obj) => (
                <option key={obj.id} value={String(obj.id)}>
                  {obj.name}
                </option>
              ))}
              {objectIdParam !== 'all' &&
              !objects.some((o) => String(o.id) === objectIdParam) ? (
                <option value={objectIdParam}>历史对象 #{objectIdParam}</option>
              ) : null}
            </select>

            <select
              aria-label="变更动作"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              disabled={restoreMutation.isPending}
              onChange={(e) => updateParam('action', e.target.value)}
              value={actionParam}
            >
              <option value="">全部动作</option>
              {Object.entries(ACTION_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>

            <label
              className="flex items-center gap-1.5 text-xs"
              htmlFor={`${dateId}-since`}
            >
              起始日期
              <Input
                className="h-9 w-36 text-xs"
                disabled={restoreMutation.isPending}
                id={`${dateId}-since`}
                onChange={(e) => handleDateChange('since', e.target.value)}
                type="date"
                value={dateInputValue(sinceParam)}
              />
            </label>

            <label
              className="flex items-center gap-1.5 text-xs"
              htmlFor={`${dateId}-until`}
            >
              结束日期
              <Input
                className="h-9 w-36 text-xs"
                disabled={restoreMutation.isPending}
                id={`${dateId}-until`}
                onChange={(e) => handleDateChange('until', e.target.value)}
                type="date"
                value={dateInputValue(untilParam)}
              />
            </label>

            <Button
              disabled={restoreMutation.isPending}
              onClick={handleReset}
              size="sm"
              type="button"
              variant="outline"
            >
              重置
            </Button>
          </div>

          {activeChips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {activeChips.map((chip) => (
                <span
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/40 px-2 py-0.5 text-foreground"
                  key={chip.key}
                >
                  {chip.label}：{chip.value}
                  <button
                    aria-label={`清除${chip.label}`}
                    className="text-muted hover:text-foreground"
                    onClick={() => updateParam(chip.key, '')}
                    type="button"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,44fr)_minmax(0,56fr)]">
            <div className="min-w-0 space-y-3">
              <Table
                aria-busy={historyQuery.isFetching}
                className="min-w-[355px] table-fixed"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[48%]">版本 / 对象</TableHead>
                    <TableHead className="w-[24%]">操作人</TableHead>
                    <TableHead className="w-[28%]">记录时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => {
                    const id = revisionId(row);
                    const action = String(row.action ?? 'updated');
                    const current = id === revisionId(detailRow);
                    return (
                      <TableRow
                        className={cn(
                          'cursor-pointer',
                          current && 'bg-[#eaf4ff] hover:bg-[#e3efff]',
                        )}
                        data-state={current ? 'selected' : undefined}
                        key={id}
                        onClick={() => selectRevision(id)}
                      >
                        <TableCell>
                          <button
                            aria-pressed={current}
                            className="max-w-full truncate rounded text-left text-xs font-medium text-accent focus-visible:outline-2"
                            onClick={(event) => {
                              event.stopPropagation();
                              selectRevision(id);
                            }}
                            type="button"
                          >
                            #{id} {objectName(row)}
                          </button>
                          <div className="mt-0.5 text-xs text-muted">
                            {ACTION_LABELS[action] ?? action} ·{' '}
                            {changesOf(row).length} 个字段
                          </div>
                        </TableCell>
                        <TableCell className="truncate text-xs">
                          {String(row.actor ?? '系统')}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs tabular-nums">
                          {formatTime(row.created_at)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {items.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="py-8 text-center text-sm text-muted"
                        colSpan={3}
                      >
                        {historyQuery.isPending
                          ? '正在读取配置历史…'
                          : historyQuery.isError
                            ? '无法读取配置历史'
                            : '暂无配置版本。'}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
              {historyQuery.isError ? (
                <Button
                  onClick={() => void historyQuery.refetch()}
                  size="sm"
                  variant="outline"
                >
                  重试
                </Button>
              ) : null}
              <ListPagination
                disabled={paginationDisabled}
                label="配置历史分页"
                onPage={(value) => updateParam('page', String(value))}
                onPageSize={(value) => updateParam('page_size', String(value))}
                page={page}
                pageSize={pageSize}
                total={historyQuery.isSuccess ? total : undefined}
              />
            </div>

            {/* 桌面端 xl 吸顶右侧 Diff 面板 */}
            <section
              aria-labelledby="config-revision-title"
              className="hidden min-w-0 space-y-4 rounded-lg border border-border bg-surface p-4 xl:sticky xl:top-3 xl:block xl:max-h-[calc(100dvh-24px)] xl:overflow-y-auto"
            >
              <h2 className="text-sm font-semibold" id="config-revision-title">
                {detailRow
                  ? `版本 #${revisionId(detailRow)} · ${objectName(detailRow)}`
                  : '变更差异'}
              </h2>
              {detailChanges.length ? (
                <div className="space-y-2.5">
                  <Table className="table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[31%]">字段</TableHead>
                        <TableHead className="w-[34.5%]">变更前</TableHead>
                        <TableHead className="w-[34.5%]">变更后</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleDiffChanges.map((change) => (
                        <TableRow key={change.field}>
                          <TableCell className="break-words text-xs font-medium">
                            {formatFieldLabel(
                              change.field,
                              hasTargetBranchesInDiff,
                            )}
                          </TableCell>
                          {change.secret ? (
                            <>
                              <TableCell className="text-xs text-subtle">
                                已隐藏
                              </TableCell>
                              <TableCell className="text-xs">
                                <Badge variant="secondary">
                                  凭据已变更，明文不回显
                                </Badge>
                              </TableCell>
                            </>
                          ) : (
                            <>
                              <TableCell className="whitespace-pre-wrap break-all text-xs">
                                {formatFieldValue(change.before)}
                              </TableCell>
                              <TableCell className="whitespace-pre-wrap break-all text-xs">
                                {formatFieldValue(change.after)}
                              </TableCell>
                            </>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {hiddenDiffCount > 0 ? (
                    <Button
                      aria-expanded={showAllFields}
                      className="h-auto px-0 text-xs"
                      onClick={() => setShowAllFields((v) => !v)}
                      size="sm"
                      type="button"
                      variant="link"
                    >
                      {showAllFields
                        ? '收起其余字段'
                        : `展开其余 ${hiddenDiffCount} 个字段`}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="py-5 text-center text-xs text-muted">
                  {detailRow ? '该版本暂无字段差异' : '暂无可查看的版本'}
                </p>
              )}
              {canRestore && detailRow ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="text-xs text-muted">
                    {blockReason || '恢复会生成新版本，随后需重新验证连接。'}
                  </span>
                  <Button
                    disabled={restoreMutation.isPending || Boolean(blockReason)}
                    onClick={() =>
                      setRestoreTarget({
                        kind,
                        objectId: detailObjectId,
                        objectName: objectName(detailRow),
                        revisionId: revisionId(detailRow),
                      })
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    核对并恢复
                  </Button>
                </div>
              ) : null}
            </section>
          </div>
        </CardContent>
      </Card>

      {/* 窄屏 <xl 变更差异抽屉 */}
      <Sheet onOpenChange={setMobileDrawerOpen} open={mobileDrawerOpen}>
        <SheetContent className="max-w-[520px] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {detailRow
                ? `版本 #${revisionId(detailRow)} · ${objectName(detailRow)}`
                : '变更差异'}
            </SheetTitle>
            <SheetDescription className="sr-only">
              查看配置版本字段变更差异。
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-4">
            {detailChanges.length ? (
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[31%]">字段</TableHead>
                    <TableHead className="w-[34.5%]">变更前</TableHead>
                    <TableHead className="w-[34.5%]">变更后</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detailChanges.map((change) => (
                    <TableRow key={`m-${change.field}`}>
                      <TableCell className="break-words text-xs font-medium">
                        {formatFieldLabel(
                          change.field,
                          hasTargetBranchesInDiff,
                        )}
                      </TableCell>
                      {change.secret ? (
                        <>
                          <TableCell className="text-xs text-subtle">
                            已隐藏
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge variant="secondary">
                              凭据已变更，明文不回显
                            </Badge>
                          </TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell className="whitespace-pre-wrap break-all text-xs">
                            {formatFieldValue(change.before)}
                          </TableCell>
                          <TableCell className="whitespace-pre-wrap break-all text-xs">
                            {formatFieldValue(change.after)}
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="py-5 text-center text-xs text-muted">
                该版本暂无字段差异
              </p>
            )}
            {canRestore && detailRow ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-xs text-muted">
                  {blockReason || '恢复会生成新版本，随后需重新验证连接。'}
                </span>
                <Button
                  disabled={restoreMutation.isPending || Boolean(blockReason)}
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    setRestoreTarget({
                      kind,
                      objectId: detailObjectId,
                      objectName: objectName(detailRow),
                      revisionId: revisionId(detailRow),
                    });
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  核对并恢复
                </Button>
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      {/* 安全恢复确认弹窗 */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setRestoreTarget(null);
        }}
        open={Boolean(restoreTarget)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              恢复“{restoreTarget?.objectName}”到版本 #
              {restoreTarget?.revisionId}？
            </DialogTitle>
            <DialogDescription>
              将生成新版本；如涉及外部凭据请随后核对连接状态。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setRestoreTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={restoreMutation.isPending}
              onClick={() => void confirmRestore()}
              type="button"
            >
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
