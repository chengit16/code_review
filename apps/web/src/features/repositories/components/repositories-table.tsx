'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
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
  repositoriesListQuery,
  repositoryEffectiveConfigQuery,
} from '../api/queries';

function RepositoryConfigSheet({
  onOpenChange,
  repositoryId,
}: {
  repositoryId: number | null;
  onOpenChange: (open: boolean) => void;
}) {
  const query = useQuery({
    ...repositoryEffectiveConfigQuery(repositoryId ?? 0),
    enabled: repositoryId !== null,
  });

  return (
    <Sheet onOpenChange={onOpenChange} open={repositoryId !== null}>
      <SheetContent className="max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            仓库生效配置 {repositoryId === null ? '' : `#${repositoryId}`}
          </SheetTitle>
          <SheetDescription>
            当前项目实际继承与覆盖后的脱敏配置快照
          </SheetDescription>
        </SheetHeader>

        {query.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : query.isError ? (
          <div className="space-y-2 rounded-lg border border-danger/40 p-4">
            <p className="text-sm text-danger" role="alert">
              {parseProblemDetails(query.error).message}
            </p>
            <Button
              onClick={() => query.refetch()}
              size="sm"
              variant="secondary"
            >
              重试
            </Button>
          </div>
        ) : (
          <pre className="overflow-x-auto rounded-lg border border-border bg-bg p-4 font-mono text-xs text-foreground">
            {JSON.stringify(query.data, null, 2)}
          </pre>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** 存量 GitLab 仓库接入清单与生效配置查看面板。 */
export function RepositoriesTable() {
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const query = useQuery(repositoriesListQuery());

  const q = keyword.trim().toLowerCase();
  const items = (query.data ?? []).filter((repo) => {
    if (q.length === 0) return true;
    return [repo.name, repo.gitlab_project_path, repo.repo_url]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="repo-search">
            搜索仓库名称或路径
          </label>
          <Input
            className="w-64"
            id="repo-search"
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索仓库名称 / GitLab 路径"
            value={keyword}
          />
        </div>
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

      {query.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      ) : query.isError ? (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-danger">加载仓库配置失败</CardTitle>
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
      ) : items.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无匹配仓库</CardTitle>
            <CardDescription>
              请确认已接入 GitLab 项目或清空搜索条件。
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>项目名称 / 路径</TableHead>
                <TableHead>默认分支</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>Webhook 入口</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((repo) => {
                const active = repo.enabled ?? repo.is_active ?? true;
                return (
                  <TableRow key={repo.id}>
                    <TableCell className="font-mono text-xs">
                      #{repo.id}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">
                        {repo.name ||
                          repo.gitlab_project_path ||
                          `Repo #${repo.id}`}
                      </div>
                      {repo.gitlab_project_path ? (
                        <div className="font-mono text-xs text-muted">
                          {repo.gitlab_project_path}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {repo.default_branch ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={active ? 'success' : 'secondary'}>
                        {active ? '已启用' : '已停用'}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-xs truncate font-mono text-xs text-muted">
                      {repo.webhook_url ?? '-'}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        onClick={() => setSelectedId(repo.id)}
                        size="sm"
                        variant="secondary"
                      >
                        生效配置
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <RepositoryConfigSheet
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        repositoryId={selectedId}
      />
    </div>
  );
}
