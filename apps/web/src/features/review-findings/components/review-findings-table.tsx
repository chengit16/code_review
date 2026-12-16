'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import { reviewFindingsListQuery } from '../api/queries';
import { ReviewFindingDetailSheet } from './review-finding-detail-sheet';

function severityVariant(raw?: string | null): BadgeProps['variant'] {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'HIGH') return 'destructive';
  if (upper === 'MEDIUM') return 'warning';
  if (upper === 'LOW') return 'secondary';
  return 'outline';
}

/** 统一 Findings 处置列表：服务端筛选与稳定分页 + 侧边详情处置抽屉。 */
export function ReviewFindingsTable() {
  const [handling, setHandling] = useState<'all' | 'pending' | 'handled'>(
    'pending',
  );
  const [severity, setSeverity] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    null,
  );

  const query = useQuery(
    reviewFindingsListQuery({ handling, severity, q: keyword, page }),
  );

  const totalPages =
    query.data === undefined
      ? 1
      : Math.max(1, Math.ceil(query.data.total / query.data.page_size));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          onValueChange={(value) => {
            setHandling(value as 'all' | 'pending' | 'handled');
            setPage(1);
          }}
          value={handling}
        >
          <TabsList>
            <TabsTrigger value="pending">待处置</TabsTrigger>
            <TabsTrigger value="handled">已处置</TabsTrigger>
            <TabsTrigger value="all">全部</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="findings-severity">
            严重级别筛选
          </label>
          <select
            className={cn(
              'h-9 rounded-lg border border-border bg-bg px-3',
              'text-sm text-foreground outline-none focus:border-accent',
            )}
            id="findings-severity"
            onChange={(event) => {
              setSeverity(event.target.value);
              setPage(1);
            }}
            value={severity}
          >
            <option value="all">全部级别</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <label className="sr-only" htmlFor="findings-search">
            搜索文件或问题内容
          </label>
          <Input
            className="w-56"
            id="findings-search"
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            placeholder="搜索文件路径 / 摘要"
            value={keyword}
          />

          <Button
            disabled={query.isFetching}
            onClick={() => query.refetch()}
            size="sm"
            variant="secondary"
          >
            <RefreshCw className="size-3.5" />
            <span>刷新</span>
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      ) : query.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载 Findings 失败</CardTitle>
            <CardDescription role="alert">
              {parseProblemDetails(query.error).message}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => query.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : query.data.items.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无匹配的 Findings</CardTitle>
            <CardDescription>尝试放宽处置状态或严重级别筛选。</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>级别</TableHead>
                  <TableHead>仓库 / 文件</TableHead>
                  <TableHead>摘要</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.items.map((item) => (
                  <TableRow key={item.finding_id}>
                    <TableCell>
                      <Badge variant={severityVariant(item.severity)}>
                        {item.severity ?? 'INFO'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium text-foreground">
                        {item.repository_name ?? `Job #${item.job_id}`}
                      </div>
                      <div className="font-mono text-xs text-muted">
                        {item.path}
                        {item.start_line ? `:${item.start_line}` : ''}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-md truncate text-xs text-foreground">
                      {item.summary ?? item.content ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.handling === 'handled' ? 'success' : 'warning'
                        }
                      >
                        {item.handling === 'handled'
                          ? (item.feedback ?? '已处置')
                          : '待处置'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        onClick={() => setSelectedFindingId(item.finding_id)}
                        size="sm"
                        variant="secondary"
                      >
                        处置
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              共 {query.data.total} 条 · 第 {page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <Button
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                size="sm"
                variant="secondary"
              >
                上一页
              </Button>
              <Button
                disabled={page >= totalPages}
                onClick={() =>
                  setPage((current) => Math.min(totalPages, current + 1))
                }
                size="sm"
                variant="secondary"
              >
                下一页
              </Button>
            </div>
          </div>
        </>
      )}

      <ReviewFindingDetailSheet
        findingId={selectedFindingId}
        onOpenChange={(open) => {
          if (!open) setSelectedFindingId(null);
        }}
      />
    </div>
  );
}
