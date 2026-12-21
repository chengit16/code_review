'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { parseProblemDetails } from '@/lib/api';
import {
  overviewFailuresQuery,
  overviewQualitySamplesQuery,
} from '../api/queries';

export interface QualitySamplesSheetProps {
  open: boolean;
  onClose: () => void;
  days: number;
  repositoryId: string;
  repositoryName?: string;
  feedback: 'all' | 'helpful' | 'false_positive' | 'ignored' | 'unmarked';
  category: string;
  severity: string;
  page: number;
  since?: string | null;
  until?: string | null;
  categories: string[];
  onFilterChange: (
    key:
      | 'sample_feedback'
      | 'sample_category'
      | 'sample_severity'
      | 'sample_page',
    value: string,
  ) => void;
  onClear: () => void;
}

const SAMPLE_SEVERITY_LABELS: Record<string, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  unclassified: '未分级',
};

const SAMPLE_FEEDBACK_LABELS: Record<string, string> = {
  helpful: '已采纳',
  false_positive: '误报',
  ignored: '暂不处理',
  unmarked: '未反馈',
};

/** 首页评审质量样本抽屉（按需读取 `/api/review-effectiveness/findings`）。 */
export function QualitySamplesSheet({
  open,
  onClose,
  days,
  repositoryId,
  repositoryName,
  feedback,
  category,
  severity,
  page,
  since,
  until,
  categories,
  onFilterChange,
  onClear,
}: QualitySamplesSheetProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const returnPath = searchParams.toString()
    ? `${pathname}?${searchParams.toString()}`
    : pathname;
  const samples = useQuery({
    ...overviewQualitySamplesQuery({
      days,
      repositoryId,
      feedback,
      category,
      severity,
      page,
      since: since ?? null,
      until: until ?? null,
    }),
    enabled: open,
  });

  const totalPages = Math.max(1, Math.ceil((samples.data?.total ?? 0) / 10));

  return (
    <Sheet
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open={open}
    >
      <SheetContent className="max-w-4xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>评审质量样本</SheetTitle>
          <SheetDescription>
            {repositoryName ??
              (repositoryId ? `项目 #${repositoryId}` : '全部项目')}{' '}
            · 来源窗口：{since ?? `近 ${days} 天`} 至 {until ?? '当前'}（UTC）
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="样本反馈"
              className="h-8 rounded-md border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                onFilterChange(
                  'sample_feedback',
                  e.target.value === 'all' ? '' : e.target.value,
                )
              }
              value={feedback}
            >
              <option value="all">全部反馈</option>
              <option value="helpful">已采纳</option>
              <option value="false_positive">误报</option>
              <option value="ignored">暂不处理</option>
              <option value="unmarked">未反馈</option>
            </select>

            {categories.length > 0 ? (
              <select
                aria-label="样本类别"
                className="h-8 rounded-md border border-input bg-surface px-2.5 text-xs"
                onChange={(e) =>
                  onFilterChange('sample_category', e.target.value)
                }
                value={category}
              >
                <option value="">全部类别</option>
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="样本严重级别"
              className="h-8 rounded-md border border-input bg-surface px-2.5 text-xs"
              onChange={(e) =>
                onFilterChange(
                  'sample_severity',
                  e.target.value === 'all' ? '' : e.target.value,
                )
              }
              value={severity}
            >
              <option value="all">全部级别</option>
              <option value="critical">严重</option>
              <option value="high">高危</option>
              <option value="medium">中危</option>
              <option value="low">低危</option>
              <option value="unclassified">未分级</option>
            </select>

            <Button onClick={onClear} size="sm" variant="outline">
              清除样本筛选
            </Button>
          </div>

          {samples.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : samples.isError ? (
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(samples.error).message}
            </p>
          ) : (
            <>
              <p className="text-xs text-muted" role="status">
                共 {samples.data.total} 条发现
              </p>
              {samples.data.items.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">
                  当前条件没有发现样本。
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>发现 / 来源</TableHead>
                      <TableHead>类别 / 级别</TableHead>
                      <TableHead>价值反馈</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {samples.data.items.map((item) => {
                      const targetHref = `/jobs/${item.job_id}?finding_id=${encodeURIComponent(item.finding_id)}&review_back=${encodeURIComponent(returnPath)}#job-result`;
                      return (
                        <TableRow
                          className="cursor-pointer hover:bg-secondary/25"
                          key={item.finding_id}
                          onClick={() => router.push(targetHref)}
                        >
                          <TableCell className="space-y-1">
                            <Link
                              className="block font-medium text-accent hover:underline"
                              href={targetHref}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {item.excerpt || `查看任务 #${item.job_id}`}
                            </Link>
                            <div className="font-mono text-xs text-muted">
                              {item.path}
                            </div>
                            <div className="text-[11px] text-muted">
                              {item.repository_name} · {item.finding_id} · 第{' '}
                              {item.source_attempt} 次 · 版本 {item.revision}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">
                            <div>{item.category || '未分类'}</div>
                            <Badge className="mt-1" variant="outline">
                              {SAMPLE_SEVERITY_LABELS[item.severity] ??
                                item.severity}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge variant="secondary">
                              {SAMPLE_FEEDBACK_LABELS[item.feedback] ??
                                item.feedback}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}

              {totalPages > 1 ? (
                <div className="flex items-center justify-end gap-2 text-xs">
                  <Button
                    disabled={page <= 1}
                    onClick={() =>
                      onFilterChange('sample_page', String(page - 1))
                    }
                    size="sm"
                    variant="outline"
                  >
                    上一页
                  </Button>
                  <span>
                    {page} / {totalPages}
                  </span>
                  <Button
                    disabled={page >= totalPages}
                    onClick={() =>
                      onFilterChange('sample_page', String(page + 1))
                    }
                    size="sm"
                    variant="outline"
                  >
                    下一页
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export interface FailuresDetailSheetProps {
  open: boolean;
  onClose: () => void;
  kind: 'job' | 'publication';
  title: string;
  since: string;
  until: string;
  repositoryId: string;
  reason: string;
  page: number;
  onPageChange: (nextPage: number) => void;
}

/** 失败评审任务 / 评论发布失败明细抽屉。 */
export function FailuresDetailSheet({
  open,
  onClose,
  kind,
  title,
  since,
  until,
  repositoryId,
  reason,
  page,
  onPageChange,
}: FailuresDetailSheetProps) {
  const details = useQuery({
    ...overviewFailuresQuery({
      kind,
      since,
      until,
      repositoryId,
      reason,
      page,
    }),
    enabled: open && since.length > 0 && until.length > 0,
  });

  const totalPages = Math.max(1, Math.ceil((details.data?.total ?? 0) / 10));

  return (
    <Sheet
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open={open}
    >
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            统计区间：{since} 至 {until}（UTC）
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-4">
          {details.isPending ? (
            <Skeleton className="h-36 w-full" />
          ) : details.isError ? (
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(details.error).message}
            </p>
          ) : (
            <>
              <p className="text-xs text-muted" role="status">
                共 {details.data.total} 条记录
              </p>
              {details.data.items.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">
                  当前条件没有异常明细。
                </p>
              ) : kind === 'publication' ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>任务</TableHead>
                      <TableHead>尝试</TableHead>
                      <TableHead>评论序号</TableHead>
                      <TableHead>生成时间（UTC）</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {details.data.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Link
                            className="font-mono text-xs text-accent hover:underline"
                            href={`/jobs/${item.job_id ?? item.id}#job-result`}
                          >
                            #{item.job_id ?? item.id}
                          </Link>
                        </TableCell>
                        <TableCell>{item.attempt_number ?? '-'}</TableCell>
                        <TableCell>
                          {item.comment_index === undefined
                            ? '-'
                            : item.comment_index + 1}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.created_at ?? '-'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>任务</TableHead>
                      <TableHead>项目</TableHead>
                      <TableHead>原因</TableHead>
                      <TableHead>结束时间（UTC）</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {details.data.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Link
                            className="font-mono text-xs text-accent hover:underline"
                            href={`/jobs/${item.id}`}
                          >
                            #{item.id}
                          </Link>
                        </TableCell>
                        <TableCell>{item.repository_name ?? '-'}</TableCell>
                        <TableCell className="text-xs">
                          {item.label ?? '-'}
                        </TableCell>
                        <TableCell className="text-xs text-muted">
                          {item.finished_at ?? '-'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {totalPages > 1 ? (
                <div className="flex items-center justify-end gap-2 text-xs">
                  <Button
                    disabled={page <= 1}
                    onClick={() => onPageChange(page - 1)}
                    size="sm"
                    variant="outline"
                  >
                    上一页
                  </Button>
                  <span>
                    {page} / {totalPages}
                  </span>
                  <Button
                    disabled={page >= totalPages}
                    onClick={() => onPageChange(page + 1)}
                    size="sm"
                    variant="outline"
                  >
                    下一页
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
