'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ListPagination } from '@/components/shared/list-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { IconAction } from '@/components/ui/icon-action';
import { Input } from '@/components/ui/input';
import { SegmentedNav } from '@/components/ui/segmented-nav';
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
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import { legacyAuditLogsQuery } from '../api/queries';

const CATEGORIES = {
  '': '全部类型',
  auth: '登录认证',
  gate: '门禁操作',
  feedback: '评审反馈',
  review: '评审任务',
  config: '系统配置',
};

const ROLES: Record<string, string> = {
  admin: '管理员',
  reviewer: '普通研发',
  reader: '只读',
};

const OUTCOMES: Record<string, string> = {
  success: '成功',
  failed: '失败',
  http_401: '认证失败',
  http_403: '无权限',
  http_404: '对象不存在',
  http_409: '状态冲突',
  http_422: '参数无效',
};

function utcBoundary(value: string, endOfDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T${endOfDay ? '23:59:59' : '00:00:00'}`);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toISOString().slice(0, 19).replace('T', ' ');
}

function formatAuditTime(value: string | null | undefined) {
  if (!value) return '—';
  const time = new Date(
    value.includes('T') ? value : `${value.replace(' ', 'T')}Z`,
  );
  return Number.isNaN(time.getTime())
    ? value
    : time.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function outcomeVariant(result: string): 'success' | 'destructive' | 'warning' {
  if (result === 'success') return 'success';
  if (
    result === 'http_401' ||
    result.startsWith('http_5') ||
    result === 'failed'
  ) {
    return 'destructive';
  }
  return 'warning';
}

const SELECT_CLASS =
  'h-9 rounded-[7px] border border-input bg-surface px-2.5 text-[13px]';

export function AuditLogsView() {
  const pathname = usePathname();
  const params = useSearchParams();
  const q = params.get('audit_q') ?? '';
  const actor = params.get('audit_actor') ?? '';
  const category = params.get('audit_category') ?? '';
  const outcome = params.get('audit_outcome') ?? '';
  const from = params.get('audit_from') ?? '';
  const to = params.get('audit_to') ?? '';
  const rawPage = Number(params.get('audit_page'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawSize = Number(params.get('audit_page_size'));
  const pageSize = [25, 50, 100].includes(rawSize) ? rawSize : 25;

  const [searchDraft, setSearchDraft] = useState(q);
  const [dateError, setDateError] = useState('');
  const [selectedId, setSelectedId] = useState<string | number | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  useEffect(() => setSearchDraft(q), [q]);

  const query = useQuery(
    legacyAuditLogsQuery({
      page,
      page_size: pageSize,
      ...(q ? { q } : {}),
      ...(actor ? { actor } : {}),
      ...(category ? { category } : {}),
      ...(outcome ? { outcome } : {}),
      ...(from ? { since: utcBoundary(from) } : {}),
      ...(to ? { until: utcBoundary(to, true) } : {}),
    }),
  );
  const items = query.data?.items ?? [];
  const actors = [...new Set([...(query.data?.actors ?? []), actor])].filter(
    Boolean,
  );
  const hasFilters = Boolean(
    q || actor || category || outcome || from || to || dateError,
  );
  const selectedEntry =
    selectedId !== null
      ? (items.find(
          (item) =>
            (item.id ?? `${item.created_at}-${item.action}`) === selectedId,
        ) ?? null)
      : null;

  function update(filter: Record<string, string>) {
    const next = new URLSearchParams(window.location.search);
    if (!('page' in filter)) next.delete('audit_page');
    for (const [key, value] of Object.entries(filter)) {
      if (value) next.set(`audit_${key}`, value);
      else next.delete(`audit_${key}`);
    }
    setSelectedId(null);
    setMobileDetailOpen(false);
    const search = next.toString();
    window.history.pushState(
      null,
      '',
      search ? `${pathname}?${search}` : pathname,
    );
  }

  function updateDate(field: 'from' | 'to', value: string) {
    const current = new URLSearchParams(window.location.search);
    const first = field === 'from' ? value : current.get('audit_from');
    const last = field === 'to' ? value : current.get('audit_to');
    if (first && last && first > last) {
      setDateError('开始日期不能晚于结束日期');
      return;
    }
    setDateError('');
    update({ [field]: value });
  }

  function renderObjectContent(item: (typeof items)[number], compact: boolean) {
    const objectLabel = item.object_type_label ?? item.object_type;
    const object =
      objectLabel && item.object_id != null
        ? `${objectLabel} #${item.object_id}`
        : objectLabel;
    const target = item.target_path;
    return (
      <div className="grid gap-0.5">
        {object ? (
          target && /^\/(?![\\/])/.test(target) ? (
            <Link
              className="text-accent hover:underline"
              href={target}
              onClick={(e) => e.stopPropagation()}
            >
              {object}
            </Link>
          ) : (
            <span className="font-medium text-foreground">{object}</span>
          )
        ) : null}
        {item.summary ? (
          <span
            className={cn('text-muted', compact && 'line-clamp-2')}
            title={item.summary}
          >
            {item.summary}
          </span>
        ) : null}
        {!object && !item.summary ? (
          <span className="text-subtle">—</span>
        ) : null}
      </div>
    );
  }

  function renderEvidence(entry: (typeof items)[number]) {
    const result = entry.outcome || 'failed';
    const outcomeLabel =
      OUTCOMES[result] ?? (result.startsWith('http_5') ? '服务异常' : result);
    const actorDisplay = entry.actor_name || entry.actor || '匿名';
    const role = entry.actor_role ? ROLES[entry.actor_role] : undefined;
    return (
      <dl className="divide-y divide-border text-xs">
        <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-2">
          <dt className="text-muted">对象</dt>
          <dd className="min-w-0 break-words">
            {renderObjectContent(entry, false)}
          </dd>
        </div>
        <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-2">
          <dt className="text-muted">操作人</dt>
          <dd className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
              <span>{actorDisplay}</span>
              {role ? <Badge variant="outline">{role}</Badge> : null}
            </div>
            {entry.client_ip ? (
              <div className="font-mono text-subtle">{entry.client_ip}</div>
            ) : null}
          </dd>
        </div>
        <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-2">
          <dt className="text-muted">时间</dt>
          <dd className="tabular-nums text-foreground">
            {formatAuditTime(entry.created_at)}
          </dd>
        </div>
        <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-2">
          <dt className="text-muted">请求</dt>
          <dd className="min-w-0 break-all">
            <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11.5px]">
              {entry.action || '—'}
            </code>
          </dd>
        </div>
        <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-2">
          <dt className="text-muted">结果</dt>
          <dd>
            <Badge variant={outcomeVariant(result)}>{outcomeLabel}</Badge>
          </dd>
        </div>
      </dl>
    );
  }

  return (
    <Card className="space-y-3.5 rounded-xl border-card-border p-4 sm:px-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: searchDraft.trim() });
          }}
        >
          <select
            aria-label="操作类型"
            className={SELECT_CLASS}
            onChange={(event) => update({ category: event.target.value })}
            value={category}
          >
            {Object.entries(CATEGORIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="操作人"
            className={SELECT_CLASS}
            onChange={(event) => update({ actor: event.target.value })}
            value={actor}
          >
            <option value="">全部操作人</option>
            {actors.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <Input
            aria-label="开始日期"
            className="h-9 w-34 rounded-[7px] text-xs"
            onChange={(event) => updateDate('from', event.target.value)}
            type="date"
            value={from}
          />
          <Input
            aria-label="结束日期"
            className="h-9 w-34 rounded-[7px] text-xs"
            onChange={(event) => updateDate('to', event.target.value)}
            type="date"
            value={to}
          />
          <Input
            aria-label="搜索操作日志"
            className="h-9 w-48 rounded-[7px] text-[13px]"
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="搜索操作人、动作或 IP"
            value={searchDraft}
          />
          <Button size="sm" type="submit" variant="outline">
            搜索
          </Button>
        </form>
        <div className="flex items-center gap-2">
          {query.isSuccess ? (
            <span className="text-xs text-muted tabular-nums">
              共 {query.data.total.toLocaleString('zh-CN')} 条
            </span>
          ) : null}
          {hasFilters ? (
            <Button
              onClick={() => {
                setDateError('');
                setSearchDraft('');
                update({
                  q: '',
                  actor: '',
                  category: '',
                  outcome: '',
                  from: '',
                  to: '',
                });
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <RotateCcw className="size-3.5" />
              重置
            </Button>
          ) : null}
          <IconAction
            disabled={query.isFetching}
            hint="刷新日志"
            icon={
              <RefreshCw
                className={cn('size-3.5', query.isFetching && 'animate-spin')}
              />
            }
            label="刷新日志"
            onClick={() => void query.refetch()}
            size="sm"
          />
        </div>
      </div>

      {/* 操作结果分段筛选条（对齐 8781 Segmented） */}
      <div>
        <SegmentedNav
          ariaLabel="操作结果筛选"
          items={[
            { value: '', label: '全部结果' },
            { value: 'success', label: '成功' },
            { value: 'failed', label: '失败' },
          ]}
          onChange={(val) => update({ outcome: val })}
          size="sm"
          value={outcome}
        />
      </div>

      {dateError ? (
        <p className="text-sm text-danger" role="alert">
          {dateError}
        </p>
      ) : null}
      {query.isError ? (
        <p className="text-sm text-danger" role="alert">
          {parseProblemDetails(query.error).message}
        </p>
      ) : null}

      <div
        className={cn(
          'grid items-start gap-4',
          selectedEntry && 'xl:grid-cols-[minmax(0,60fr)_minmax(0,40fr)]',
        )}
      >
        <div className="min-w-0 space-y-3">
          <Table
            aria-busy={query.isFetching}
            className={cn(
              'table-fixed',
              selectedEntry ? 'min-w-[470px]' : 'min-w-[570px]',
            )}
          >
            <TableHeader>
              <TableRow>
                <TableHead className={selectedEntry ? 'w-[124px]' : 'w-[17%]'}>
                  时间
                </TableHead>
                <TableHead className={selectedEntry ? 'w-[102px]' : 'w-[20%]'}>
                  操作人
                </TableHead>
                <TableHead className={selectedEntry ? 'w-[100px]' : 'w-[19%]'}>
                  操作
                </TableHead>
                <TableHead className={selectedEntry ? 'w-[78px]' : 'w-[12%]'}>
                  结果
                </TableHead>
                <TableHead className={selectedEntry ? '' : 'w-[32%]'}>
                  对象
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const rowKey = item.id ?? `${item.created_at}-${item.action}`;
                const isSelected = selectedId === rowKey;
                const result = item.outcome || 'failed';
                const outcomeLabel =
                  OUTCOMES[result] ??
                  (result.startsWith('http_5') ? '服务异常' : result);
                const actorDisplay = item.actor_name || item.actor || '匿名';
                const role = item.actor_role
                  ? ROLES[item.actor_role]
                  : undefined;
                const hasHumanAction = Boolean(
                  item.action_label && item.action_label !== item.action,
                );
                const actionDisplay = item.action_label || item.action || '—';

                return (
                  <TableRow
                    className={cn(
                      'cursor-pointer',
                      isSelected && 'bg-[#eaf4ff] hover:bg-[#e3efff]',
                    )}
                    data-state={isSelected ? 'selected' : undefined}
                    key={rowKey}
                    onClick={() => {
                      setSelectedId(rowKey);
                      if (
                        typeof window !== 'undefined' &&
                        window.innerWidth < 1280
                      ) {
                        setMobileDetailOpen(true);
                      }
                    }}
                  >
                    <TableCell className="whitespace-nowrap py-3 align-top text-xs tabular-nums">
                      {formatAuditTime(item.created_at)}
                    </TableCell>
                    <TableCell className="py-3 align-top text-xs">
                      <div className="flex flex-wrap items-center gap-1 font-medium">
                        <span className="truncate">{actorDisplay}</span>
                        {role ? <Badge variant="outline">{role}</Badge> : null}
                      </div>
                      {item.client_ip && !selectedEntry ? (
                        <div className="mt-0.5 truncate font-mono text-[11px] text-subtle">
                          {item.client_ip}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="py-3 align-top text-xs">
                      {hasHumanAction ? (
                        <span className="text-foreground">{actionDisplay}</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.category_label ? (
                            <Badge variant="outline">
                              {item.category_label}
                            </Badge>
                          ) : null}
                          <span className="truncate">{actionDisplay}</span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <Badge variant={outcomeVariant(result)}>
                        {outcomeLabel}
                      </Badge>
                    </TableCell>
                    <TableCell className="py-3 align-top text-xs">
                      {renderObjectContent(item, true)}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!items.length ? (
                <TableRow>
                  <TableCell
                    className="py-8 text-center text-sm text-muted"
                    colSpan={5}
                  >
                    {query.isPending
                      ? '正在读取操作日志…'
                      : query.isError
                        ? '无法读取操作日志'
                        : '暂无匹配记录'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>

          <ListPagination
            disabled={!query.isSuccess || query.isFetching}
            label="操作日志分页"
            onPage={(value) => update({ page: String(value) })}
            onPageSize={(value) => update({ page_size: String(value) })}
            page={page}
            pageSize={pageSize}
            total={query.isSuccess ? query.data.total : undefined}
          />
        </div>

        {/* 桌面端 xl 右侧吸顶详情面板 */}
        {selectedEntry ? (
          <aside className="hidden rounded-lg border border-border bg-surface p-4 xl:sticky xl:top-3 xl:block xl:max-h-[calc(100dvh-24px)] xl:overflow-y-auto">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2.5">
              <h2 className="text-sm font-semibold">
                日志 #{String(selectedEntry.id ?? '—')}
              </h2>
              <IconAction
                hint="关闭日志详情"
                icon={<X className="size-4" />}
                label="关闭"
                onClick={() => setSelectedId(null)}
                size="sm"
              />
            </div>
            {renderEvidence(selectedEntry)}
          </aside>
        ) : null}
      </div>

      {/* 窄屏 <xl 日志详情抽屉 */}
      <Sheet
        onOpenChange={(open) => {
          setMobileDetailOpen(open);
          if (!open) setSelectedId(null);
        }}
        open={mobileDetailOpen && selectedEntry !== null}
      >
        <SheetContent className="max-w-[378px] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>日志 #{String(selectedEntry?.id ?? '—')}</SheetTitle>
            <SheetDescription className="sr-only">
              查看操作日志详细审计信息。
            </SheetDescription>
          </SheetHeader>
          {selectedEntry ? (
            <div className="mt-4">{renderEvidence(selectedEntry)}</div>
          ) : null}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
