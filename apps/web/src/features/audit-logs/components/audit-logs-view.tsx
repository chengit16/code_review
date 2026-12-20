'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ListPagination } from '@/components/shared/list-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { parseProblemDetails } from '@/lib/api';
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

const SELECT_CLASS =
  'h-9 rounded-lg border border-input bg-surface px-2.5 text-xs';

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
  const actors = [...new Set([...(query.data?.actors ?? []), actor])].filter(
    Boolean,
  );
  const hasFilters = Boolean(
    q || actor || category || outcome || from || to || dateError,
  );

  function update(filter: Record<string, string>) {
    const next = new URLSearchParams(window.location.search);
    if (!('page' in filter)) next.delete('audit_page');
    for (const [key, value] of Object.entries(filter)) {
      if (value) next.set(`audit_${key}`, value);
      else next.delete(`audit_${key}`);
    }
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

  return (
    <Card className="space-y-4">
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
          <select
            aria-label="操作结果"
            className={SELECT_CLASS}
            onChange={(event) => update({ outcome: event.target.value })}
            value={outcome}
          >
            <option value="">全部结果</option>
            <option value="success">成功</option>
            <option value="failed">失败</option>
          </select>
          <Input
            aria-label="开始日期"
            className="h-9 w-34 text-xs"
            onChange={(event) => updateDate('from', event.target.value)}
            type="date"
            value={from}
          />
          <Input
            aria-label="结束日期"
            className="h-9 w-34 text-xs"
            onChange={(event) => updateDate('to', event.target.value)}
            type="date"
            value={to}
          />
          <Input
            aria-label="搜索操作日志"
            className="h-9 w-44 text-xs"
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="搜索操作人、动作或 IP"
            value={searchDraft}
          />
          <Button size="sm" type="submit" variant="outline">
            搜索
          </Button>
        </form>
        <div className="flex items-center gap-2">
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
          <Button
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
        </div>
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
      <Table aria-busy={query.isFetching} className="min-w-168">
        <TableHeader>
          <TableRow>
            <TableHead>时间</TableHead>
            <TableHead>操作人</TableHead>
            <TableHead>操作</TableHead>
            <TableHead>结果</TableHead>
            <TableHead>对象</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {query.data?.items.map((item) => {
            const result = item.outcome || 'failed';
            const outcomeLabel =
              OUTCOMES[result] ??
              (result.startsWith('http_5') ? '服务异常' : result);
            const actorDisplay = item.actor_name || item.actor || '匿名';
            const role = item.actor_role ? ROLES[item.actor_role] : undefined;
            const objectLabel = item.object_type_label ?? item.object_type;
            const object =
              objectLabel && item.object_id != null
                ? `${objectLabel} #${item.object_id}`
                : objectLabel;
            const target = item.target_path;
            const action = item.action_label || item.action || '—';
            return (
              <TableRow key={item.id ?? `${item.created_at}-${action}`}>
                <TableCell className="whitespace-nowrap text-xs">
                  {formatAuditTime(item.created_at)}
                </TableCell>
                <TableCell className="text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium">
                    {actorDisplay}
                    {role ? <Badge variant="outline">{role}</Badge> : null}
                  </div>
                  {item.client_ip ? (
                    <div className="font-mono text-muted">{item.client_ip}</div>
                  ) : null}
                </TableCell>
                <TableCell className="text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.category_label ? (
                      <Badge variant="outline">{item.category_label}</Badge>
                    ) : null}
                    <span>{action}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={result === 'success' ? 'success' : 'warning'}>
                    {outcomeLabel}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    {object && target && /^\/(?![\\/])/.test(target) ? (
                      <Link
                        className="text-accent hover:underline"
                        href={target}
                      >
                        {object}
                      </Link>
                    ) : (
                      object
                    )}
                    {item.summary ? (
                      <span className="text-muted">{item.summary}</span>
                    ) : null}
                    {!object && !item.summary ? '—' : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
          {!query.data?.items.length ? (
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
    </Card>
  );
}
