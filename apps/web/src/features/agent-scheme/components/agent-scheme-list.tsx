'use client';

import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { parseProblemDetails } from '@/lib/api';
import { useDeleteAgentScheme } from '../api/mutations';
import { agentSchemeListQuery } from '../api/queries';

/** Mastra 评审方案列表：显式覆盖加载、错误、空态与数据四态。 */
export function AgentSchemeList() {
  const query = useQuery(agentSchemeListQuery());
  const remove = useDeleteAgentScheme();

  if (query.isPending) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (query.isError) {
    const problem = parseProblemDetails(query.error);
    return (
      <Card className="border-danger/40">
        <CardHeader>
          <CardTitle className="text-danger">加载方案失败</CardTitle>
          <CardDescription role="alert">{problem.message}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={() => query.refetch()} size="sm" variant="secondary">
            重试
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (query.data.items.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>暂无 Mastra 评审方案</CardTitle>
          <CardDescription>
            请在下方新建至少一个默认方案，或执行种子脚本初始化默认方案。
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {query.data.items.map((scheme) => (
        <Card key={scheme.id}>
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>{scheme.name}</CardTitle>
                  {scheme.isDefault ? <Badge>默认</Badge> : null}
                  <Badge variant={scheme.isActive ? 'success' : 'secondary'}>
                    {scheme.isActive ? '启用' : '停用'}
                  </Badge>
                </div>
                {scheme.description.length > 0 ? (
                  <CardDescription>{scheme.description}</CardDescription>
                ) : null}
              </div>
              <Button
                aria-label={`删除方案 ${scheme.name}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(scheme.id)}
                size="icon"
                variant="ghost"
              >
                <Trash2 className="size-4 text-muted" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-muted">
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">模型: {scheme.modelName}</Badge>
              <Badge variant="outline">推理: {scheme.reasoningEffort}</Badge>
              <Badge variant="outline">最大步数: {scheme.maxSteps}</Badge>
              <Badge variant={scheme.hasApiKey ? 'success' : 'outline'}>
                {scheme.hasApiKey
                  ? `API Key: ${scheme.apiKeyMask ?? '已加密存储'}`
                  : `回退环境变量: ${scheme.apiKeyEnvVar}`}
              </Badge>
            </div>
            <p className="line-clamp-3 rounded-lg border border-border bg-bg p-3 text-foreground/90">
              {scheme.systemPrompt}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
