'use client';

import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Badge } from '@/components/ui/badge';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCreateFeedbackIssue } from '../api/mutations';
import {
  effectivenessQuery,
  feedbackListQuery,
  feedbackSummaryQuery,
} from '../api/queries';
import {
  createFeedbackFormSchema,
  FEEDBACK_KINDS,
  FEEDBACK_MODULES,
  FEEDBACK_PRIORITIES,
} from '../schema';

/** 业务反馈与评审有效性分析工作台。 */
export function FeedbackWorkbench() {
  const [days, setDays] = useState(14);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] =
    useState<(typeof FEEDBACK_KINDS)[number]>('optimization');
  const [module, setModule] =
    useState<(typeof FEEDBACK_MODULES)[number]>('评审发现');
  const [priority, setPriority] =
    useState<(typeof FEEDBACK_PRIORITIES)[number]>('P2');
  const [formError, setFormError] = useState<string | null>(null);

  const listQuery = useQuery(feedbackListQuery());
  const summaryQuery = useQuery(feedbackSummaryQuery());
  const effQuery = useQuery(effectivenessQuery(days));
  const create = useCreateFeedbackIssue();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createFeedbackFormSchema.safeParse({
      title,
      description,
      kind,
      module,
      priority,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? '表单输入无效');
      return;
    }
    setFormError(null);
    create.mutate(
      { ...parsed.data, target_scope: 'platform' },
      {
        onSuccess: () => {
          setTitle('');
          setDescription('');
        },
      },
    );
  }

  const submitMessage =
    formError ??
    (create.error === null ? null : parseProblemDetails(create.error).message);

  return (
    <Tabs defaultValue="issues">
      <TabsList>
        <TabsTrigger value="issues">
          业务反馈单（{listQuery.data?.total ?? 0}）
        </TabsTrigger>
        <TabsTrigger value="summary">反馈质量统计</TabsTrigger>
        <TabsTrigger value="effectiveness">评审有效性分析</TabsTrigger>
      </TabsList>

      <TabsContent className="space-y-6" value="issues">
        {listQuery.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : listQuery.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载反馈单失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(listQuery.error).message}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : listQuery.data.items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无业务反馈单</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>标题</TableHead>
                  <TableHead>模块 / 类型</TableHead>
                  <TableHead>优先级</TableHead>
                  <TableHead>状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listQuery.data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      #{item.id}
                    </TableCell>
                    <TableCell className="font-medium">{item.title}</TableCell>
                    <TableCell className="text-xs text-muted">
                      {item.module ?? '-'} · {item.kind ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{item.priority ?? 'P2'}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{item.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>提交优化反馈</CardTitle>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    className="block text-xs font-medium text-muted"
                    htmlFor="fb-title"
                  >
                    反馈标题
                  </label>
                  <Input
                    id="fb-title"
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="简述问题或优化诉求"
                    value={title}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    className="block text-xs font-medium text-muted"
                    htmlFor="fb-module"
                  >
                    所属模块
                  </label>
                  <select
                    className={cn(
                      'h-9 w-full rounded-lg border border-border bg-bg px-2',
                      'text-sm text-foreground outline-none focus:border-accent',
                    )}
                    id="fb-module"
                    onChange={(event) =>
                      setModule(
                        event.target.value as (typeof FEEDBACK_MODULES)[number],
                      )
                    }
                    value={module}
                  >
                    {FEEDBACK_MODULES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <label
                      className="block text-xs font-medium text-muted"
                      htmlFor="fb-kind"
                    >
                      类型
                    </label>
                    <select
                      className={cn(
                        'h-9 w-full rounded-lg border border-border bg-bg px-2',
                        'text-sm text-foreground outline-none focus:border-accent',
                      )}
                      id="fb-kind"
                      onChange={(event) =>
                        setKind(
                          event.target.value as (typeof FEEDBACK_KINDS)[number],
                        )
                      }
                      value={kind}
                    >
                      {FEEDBACK_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label
                      className="block text-xs font-medium text-muted"
                      htmlFor="fb-priority"
                    >
                      优先级
                    </label>
                    <select
                      className={cn(
                        'h-9 w-full rounded-lg border border-border bg-bg px-2',
                        'text-sm text-foreground outline-none focus:border-accent',
                      )}
                      id="fb-priority"
                      onChange={(event) =>
                        setPriority(
                          event.target
                            .value as (typeof FEEDBACK_PRIORITIES)[number],
                        )
                      }
                      value={priority}
                    >
                      {FEEDBACK_PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  className="block text-xs font-medium text-muted"
                  htmlFor="fb-desc"
                >
                  详细说明
                </label>
                <textarea
                  className={cn(
                    'min-h-24 w-full rounded-lg border border-border bg-bg p-3',
                    'text-sm text-foreground outline-none focus:border-accent',
                  )}
                  id="fb-desc"
                  onChange={(event) => setDescription(event.target.value)}
                  value={description}
                />
              </div>

              <div className="flex justify-end">
                <Button disabled={create.isPending} type="submit">
                  {create.isPending ? '提交中' : '提交反馈'}
                </Button>
              </div>

              {submitMessage === null ? null : (
                <p className="text-sm text-danger" role="alert">
                  {submitMessage}
                </p>
              )}
            </form>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="summary">
        {summaryQuery.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : summaryQuery.isError ? (
          <p className="text-sm text-danger" role="alert">
            {parseProblemDetails(summaryQuery.error).message}
          </p>
        ) : summaryQuery.data.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无已评价发现统计</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>仓库</TableHead>
                  <TableHead>有帮助</TableHead>
                  <TableHead>误报</TableHead>
                  <TableHead>忽略</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaryQuery.data.map((row, idx) => (
                  <TableRow key={row.repository_name ?? `summary-${idx}`}>
                    <TableCell className="font-medium">
                      {row.repository_name ?? '全局'}
                    </TableCell>
                    <TableCell className="text-success">
                      {row.helpful}
                    </TableCell>
                    <TableCell className="text-danger">
                      {row.false_positive}
                    </TableCell>
                    <TableCell className="text-muted">{row.ignored}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </TabsContent>

      <TabsContent className="space-y-4" value="effectiveness">
        <div className="flex items-center gap-2">
          {[7, 14, 30].map((windowDays) => (
            <Button
              key={windowDays}
              onClick={() => setDays(windowDays)}
              size="sm"
              variant={days === windowDays ? 'primary' : 'secondary'}
            >
              近 {windowDays} 天
            </Button>
          ))}
        </div>
        {effQuery.isPending ? (
          <Skeleton className="h-52 w-full" />
        ) : effQuery.isError ? (
          <p className="text-sm text-danger" role="alert">
            {parseProblemDetails(effQuery.error).message}
          </p>
        ) : (
          <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-bg p-4 font-mono text-xs text-foreground">
            {JSON.stringify(effQuery.data, null, 2)}
          </pre>
        )}
      </TabsContent>
    </Tabs>
  );
}
