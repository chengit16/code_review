'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { legacyAuditLogsQuery, v2AuditEventsQuery } from '../api/queries';

const CATEGORIES = [
  { value: '', label: '全部分类' },
  { value: 'auth', label: '登录与权限' },
  { value: 'gate', label: '合并门禁' },
  { value: 'feedback', label: '反馈与问题' },
  { value: 'review', label: '评审执行' },
  { value: 'config', label: '配置变更' },
] as const;

const OUTCOME_LABELS: Record<
  string,
  {
    label: string;
    variant: 'success' | 'warning' | 'destructive' | 'secondary';
  }
> = {
  success: { label: '成功', variant: 'success' },
  failed: { label: '失败', variant: 'destructive' },
  http_401: { label: '未认证 (401)', variant: 'warning' },
  http_403: { label: '无权限 (403)', variant: 'warning' },
  http_404: { label: '不存在 (404)', variant: 'secondary' },
  http_409: { label: '状态冲突 (409)', variant: 'warning' },
  http_422: { label: '参数校验失败 (422)', variant: 'warning' },
  http_500: { label: '服务异常 (500)', variant: 'destructive' },
};

/** 操作日志与 v2 审计双视角面板：对齐 8781 平台操作日志 5 类目、结果枚举、时间区间与 v2 审计视角。 */
export function AuditLogsView() {
  const [category, setCategory] = useState('');
  const [outcome, setOutcome] = useState('');
  const [actor, setActor] = useState('');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const v2Query = useQuery(v2AuditEventsQuery());
  const legacyQuery = useQuery(
    legacyAuditLogsQuery({
      page,
      page_size: pageSize,
      ...(category ? { category } : {}),
      ...(outcome ? { outcome } : {}),
      ...(actor.trim() ? { actor: actor.trim() } : {}),
      ...(since ? { since } : {}),
      ...(until ? { until } : {}),
      ...(q.trim() ? { q: q.trim() } : {}),
    }),
  );

  const v2Items = v2Query.data?.items ?? [];
  const legacyItems = legacyQuery.data?.items ?? [];
  const legacyTotal = legacyQuery.data?.total ?? legacyItems.length;
  const legacyTotalPages = Math.max(1, Math.ceil(legacyTotal / pageSize));

  return (
    <Tabs defaultValue="legacy">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          <TabsTrigger value="legacy">
            平台操作日志（{legacyTotal}）
          </TabsTrigger>
          <TabsTrigger value="v2">
            v2 控制面审计（{v2Items.length}）
          </TabsTrigger>
        </TabsList>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/config-history">配置历史与回滚</Link>
          </Button>
          <Button
            onClick={() => {
              void v2Query.refetch();
              void legacyQuery.refetch();
            }}
            size="sm"
            variant="outline"
          >
            <RefreshCw className="mr-1.5 size-3.5" />
            刷新
          </Button>
        </div>
      </div>

      {/* Tab 1: v2 控制面持久化审计 */}
      <TabsContent className="pt-3" value="v2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">v2 控制面审计记录</CardTitle>
          </CardHeader>
          <CardContent>
            {v2Query.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : v2Items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">
                暂无 v2 审计记录。
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>请求 ID</TableHead>
                      <TableHead>操作人</TableHead>
                      <TableHead>请求方法与路径</TableHead>
                      <TableHead>状态码</TableHead>
                      <TableHead>耗时</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {v2Items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="font-mono text-xs text-muted">
                          {item.requestId}
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {item.actorId ?? 'anonymous'}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <Badge className="mr-1.5" variant="outline">
                            {item.method}
                          </Badge>
                          {item.path}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              item.statusCode < 400 ? 'success' : 'destructive'
                            }
                          >
                            {item.statusCode}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.durationMs}ms
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Tab 2: 存量 8781 全量操作日志 */}
      <TabsContent className="pt-3" value="legacy">
        <Card>
          <CardContent className="space-y-4 pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="操作分类"
                className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
                value={category}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value || 'all'} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="执行结果"
                className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
                onChange={(e) => {
                  setOutcome(e.target.value);
                  setPage(1);
                }}
                value={outcome}
              >
                <option value="">全部结果</option>
                <option value="success">成功</option>
                <option value="failed">失败</option>
              </select>

              <Input
                aria-label="操作人筛选"
                className="h-9 w-32 text-xs"
                onChange={(e) => {
                  setActor(e.target.value);
                  setPage(1);
                }}
                placeholder="操作人"
                value={actor}
              />

              <Input
                aria-label="开始日期"
                className="h-9 w-36 text-xs"
                onChange={(e) => {
                  setSince(e.target.value);
                  setPage(1);
                }}
                type="date"
                value={since}
              />

              <Input
                aria-label="结束日期"
                className="h-9 w-36 text-xs"
                onChange={(e) => {
                  setUntil(e.target.value);
                  setPage(1);
                }}
                type="date"
                value={until}
              />

              <Input
                aria-label="关键字筛选"
                className="h-9 w-48 text-xs"
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="搜索动作、对象或详情…"
                value={q}
              />

              <select
                aria-label="每页条数"
                className="h-9 rounded-lg border border-input bg-surface px-2 text-xs"
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                value={String(pageSize)}
              >
                {[25, 50, 100].map((s) => (
                  <option key={s} value={String(s)}>
                    {s} 条/页
                  </option>
                ))}
              </select>
            </div>

            {legacyQuery.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : legacyItems.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">
                当前筛选条件下暂无平台操作日志。
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>时间</TableHead>
                      <TableHead>操作人 / 来源</TableHead>
                      <TableHead>分类与动作</TableHead>
                      <TableHead>对象与摘要</TableHead>
                      <TableHead>结果</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {legacyItems.map((item) => {
                      const rec = item as Record<string, unknown>;
                      const outcomeKey = String(rec.outcome ?? 'success');
                      const outcomeMeta = OUTCOME_LABELS[outcomeKey] ?? {
                        label: outcomeKey,
                        variant:
                          outcomeKey === 'success'
                            ? ('success' as const)
                            : ('destructive' as const),
                      };
                      const actorDisplay = String(
                        rec.actor_name ?? rec.actor ?? '系统',
                      );
                      const actorRole =
                        typeof rec.actor_role === 'string' && rec.actor_role
                          ? rec.actor_role
                          : null;
                      const clientIp =
                        typeof rec.client_ip === 'string' && rec.client_ip
                          ? rec.client_ip
                          : null;
                      const categoryLabel = String(
                        rec.category_label ?? rec.category ?? '',
                      );
                      const actionLabel = String(
                        rec.action_label ?? rec.action ?? '—',
                      );
                      const objectTypeLabel = String(
                        rec.object_type_label ?? rec.object_type ?? '',
                      );
                      const objectId =
                        rec.object_id != null && String(rec.object_id) !== ''
                          ? `#${String(rec.object_id)}`
                          : '';
                      const summaryText = String(rec.summary ?? '');
                      const targetPath =
                        typeof rec.target_path === 'string' &&
                        rec.target_path.startsWith('/')
                          ? rec.target_path
                          : null;
                      return (
                        <TableRow
                          key={String(
                            rec.id ??
                              `${String(rec.created_at ?? '')}-${String(rec.action ?? '')}`,
                          )}
                        >
                          <TableCell className="whitespace-nowrap text-xs text-muted">
                            {String(rec.created_at ?? '—')}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium text-foreground">
                              {actorDisplay}
                              {actorRole ? (
                                <span className="ml-1.5 text-[11px] font-normal text-muted">
                                  ({actorRole})
                                </span>
                              ) : null}
                            </div>
                            {clientIp ? (
                              <div className="font-mono text-[11px] text-muted">
                                {clientIp}
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs">
                            {categoryLabel ? (
                              <Badge className="mr-1.5" variant="outline">
                                {categoryLabel}
                              </Badge>
                            ) : null}
                            <span className="font-medium text-foreground">
                              {actionLabel}
                            </span>
                          </TableCell>
                          <TableCell className="text-xs">
                            {objectTypeLabel || objectId ? (
                              <div className="font-medium text-foreground">
                                {objectTypeLabel} {objectId}
                              </div>
                            ) : null}
                            {summaryText ? (
                              <div className="text-muted">{summaryText}</div>
                            ) : null}
                            {targetPath ? (
                              <Link
                                className="font-mono text-[11px] text-accent hover:underline"
                                href={targetPath}
                              >
                                {targetPath}
                              </Link>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Badge variant={outcomeMeta.variant}>
                              {outcomeMeta.label}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
              <span>
                共 {legacyTotal} 条 · 第 {page} / {legacyTotalPages} 页
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  size="sm"
                  variant="outline"
                >
                  上一页
                </Button>
                <Button
                  disabled={page >= legacyTotalPages}
                  onClick={() =>
                    setPage((p) => Math.min(legacyTotalPages, p + 1))
                  }
                  size="sm"
                  variant="outline"
                >
                  下一页
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
