'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, RotateCcw, X } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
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

function formatTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN');
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '未设置';
  if (typeof value === 'boolean') return value ? '是' : '否';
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

  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(
    null,
  );
  const [restoreTarget, setRestoreTarget] = useState<{
    kind: ConfigKind;
    objectId: number;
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
    setDetailRow(null);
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
    setDetailRow(null);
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
  const kindLabel =
    KIND_OPTIONS.find((item) => item.value === kind)?.label ?? '项目配置';

  const detailChanges = Array.isArray(detailRow?.changes)
    ? (detailRow.changes as ConfigChangeEntry[])
    : [];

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

      <Card>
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

          {historyQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : historyQuery.isError ? (
            <p className="py-8 text-center text-sm text-danger" role="alert">
              无法读取配置历史，请稍后重试。
            </p>
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">
              暂无配置版本。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>版本 / 动作</TableHead>
                    <TableHead>对象</TableHead>
                    <TableHead>操作人</TableHead>
                    <TableHead>记录时间</TableHead>
                    <TableHead>变更摘要</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => {
                    const revId = Number(row.revision_id ?? row.id ?? 0);
                    const objId = Number(row.object_id ?? 0);
                    const act = String(row.action ?? 'updated');
                    const changes = Array.isArray(row.changes)
                      ? (row.changes as ConfigChangeEntry[])
                      : [];
                    const restorable = row.restorable !== false;
                    const objMatch = objects.find((o) => o.id === objId);
                    const objDisplay = objMatch
                      ? objMatch.name
                      : objectsQuery.isSuccess
                        ? `已删除对象 #${objId}`
                        : `对象 #${objId} · 名称待确认`;
                    const blockReason = !objectsQuery.isSuccess
                      ? '状态待确认'
                      : !objMatch
                        ? '对象已删除'
                        : '';

                    return (
                      <TableRow
                        className="cursor-pointer hover:bg-secondary/25"
                        key={revId}
                        onClick={() => setDetailRow(row)}
                      >
                        <TableCell className="text-xs">
                          <div className="font-mono font-medium text-foreground">
                            #{revId}
                          </div>
                          <div className="text-[11px] text-muted">
                            {ACTION_LABELS[act] ?? act}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium text-foreground">
                            {objDisplay}
                          </div>
                          <div className="text-[11px] text-muted">
                            {kindLabel}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-foreground">
                          {String(row.actor ?? '系统')}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">
                          {formatTime(row.created_at)}
                        </TableCell>
                        <TableCell className="text-xs">
                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDetailRow(row);
                            }}
                            size="sm"
                            type="button"
                            variant="link"
                          >
                            <Eye className="mr-1 size-3.5" />
                            {changes.length} 个字段 · 查看差异
                          </Button>
                        </TableCell>
                        <TableCell
                          className="text-right text-xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!restorable ? (
                            <span className="text-muted">—</span>
                          ) : session.canEdit ? (
                            <div className="inline-flex flex-col items-end">
                              <Button
                                aria-label={`恢复版本 ${revId}`}
                                disabled={
                                  restoreMutation.isPending ||
                                  Boolean(blockReason)
                                }
                                onClick={() =>
                                  setRestoreTarget({
                                    kind,
                                    objectId: objId,
                                    revisionId: revId,
                                  })
                                }
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <RotateCcw className="mr-1 size-3" />
                                恢复
                              </Button>
                              {blockReason ? (
                                <span className="mt-0.5 text-[11px] text-muted">
                                  {blockReason}
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <nav
            aria-label="配置历史分页"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted"
          >
            <span aria-live="polite">
              {historyQuery.isSuccess
                ? `共 ${total} 条 · 第 ${Math.min(page, totalPages)} / ${totalPages} 页`
                : '总量待确认'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5">
                每页
                <select
                  aria-label="每页条数"
                  className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                  disabled={paginationDisabled}
                  onChange={(event) =>
                    updateParam('page_size', event.target.value)
                  }
                  value={String(pageSize)}
                >
                  {[25, 50, 100].map((size) => (
                    <option key={size} value={String(size)}>
                      {size} 条
                    </option>
                  ))}
                </select>
              </label>
              <Button
                disabled={paginationDisabled || page <= 1}
                onClick={() => updateParam('page', String(page - 1))}
                size="sm"
                variant="outline"
              >
                上一页
              </Button>
              <Button
                disabled={paginationDisabled || page >= totalPages}
                onClick={() => updateParam('page', String(page + 1))}
                size="sm"
                variant="outline"
              >
                下一页
              </Button>
            </div>
            <ConfigHistoryPageJump
              disabled={paginationDisabled || totalPages <= 1}
              key={`${page}-${totalPages}`}
              onPage={(value) => updateParam('page', String(value))}
              page={page}
              totalPages={totalPages}
            />
          </nav>
        </CardContent>
      </Card>

      {/* 结构化逐字段变更 Diff 抽屉 */}
      <Sheet
        onOpenChange={(open) => {
          if (!open) setDetailRow(null);
        }}
        open={Boolean(detailRow)}
      >
        <SheetContent className="max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              版本 #{String(detailRow?.revision_id ?? detailRow?.id ?? '')} ·
              对象 #{String(detailRow?.object_id ?? '')}
            </SheetTitle>
            <SheetDescription>
              操作人：{String(detailRow?.actor ?? '系统')} ·{' '}
              {formatTime(detailRow?.created_at)}
              （敏感凭据仅显示已变更提示，不回显明文）
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 space-y-3 text-xs">
            {detailChanges.length === 0 ? (
              <p className="py-6 text-center text-muted">
                该版本未记录字段级变更明细。
              </p>
            ) : (
              detailChanges.map((change) => (
                <section
                  className="space-y-1.5 rounded-lg border border-border bg-secondary/15 p-3"
                  key={change.field}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono font-semibold text-foreground">
                      {change.field}
                    </h3>
                    {change.secret ? (
                      <Badge variant="warning">凭据脱敏</Badge>
                    ) : null}
                  </div>
                  {change.secret ? (
                    <p className="text-muted">凭据已变更，明文不回显</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded border border-border bg-surface p-2">
                        <div className="mb-0.5 text-[11px] text-muted">
                          变更前
                        </div>
                        <p className="whitespace-pre-wrap break-all font-mono text-[11px] text-foreground">
                          {formatFieldValue(change.before)}
                        </p>
                      </div>
                      <div className="rounded border border-accent/30 bg-accent/5 p-2">
                        <div className="mb-0.5 text-[11px] text-accent">
                          变更后
                        </div>
                        <p className="whitespace-pre-wrap break-all font-mono text-[11px] text-foreground">
                          {formatFieldValue(change.after)}
                        </p>
                      </div>
                    </div>
                  )}
                </section>
              ))
            )}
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
              恢复对象 #{restoreTarget?.objectId} 到版本 #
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

function ConfigHistoryPageJump({
  disabled,
  page,
  totalPages,
  onPage,
}: {
  disabled: boolean;
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  const id = useId();
  const [target, setTarget] = useState(String(Math.min(page, totalPages)));
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const next = Number(target);
        if (
          !disabled &&
          Number.isInteger(next) &&
          next >= 1 &&
          next <= totalPages
        )
          onPage(next);
      }}
    >
      <label className="flex items-center gap-1.5" htmlFor={id}>
        跳至
        <Input
          aria-label="跳转页码"
          className="h-8 w-16 text-xs"
          disabled={disabled}
          id={id}
          max={totalPages}
          min={1}
          onChange={(event) => setTarget(event.target.value)}
          required
          type="number"
          value={target}
        />
        页
      </label>
      <Button disabled={disabled} size="sm" type="submit" variant="outline">
        跳转
      </Button>
    </form>
  );
}
