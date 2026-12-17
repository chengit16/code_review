'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
  restoreConfigurationApiConfigHistoryKindObjectIdRevisionIdRestorePost,
} from '@/lib/legacy-api-client';

type ConfigKind = 'repository' | 'notification_target' | 'model_profile';
type ConfigAction = '' | 'baseline' | 'created' | 'updated' | 'deleted';

/** 配置历史与一键回滚视图：支持按对象类型/动作/ID 筛选、查看快照 Diff 与恢复修订版本。 */
export function ConfigHistoryView() {
  const queryClient = useQueryClient();
  const session = useWorkspaceSession();

  const [kind, setKind] = useState<ConfigKind>('repository');
  const [action, setAction] = useState<ConfigAction>('');
  const [objectIdInput, setObjectIdInput] = useState('');
  const [page, setPage] = useState(1);
  const [detailRow, setDetailRow] = useState<Record<string, unknown> | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ['config-history', kind, action, objectIdInput, page],
    queryFn: async () => {
      const { data, error } =
        await configHistorySearchApiConfigHistorySearchGet({
          client: legacyApiClient,
          query: {
            kind,
            ...(action ? { action } : {}),
            ...(objectIdInput && /^\d+$/.test(objectIdInput)
              ? { object_id: Number(objectIdInput) }
              : {}),
            page,
            page_size: 25,
          },
        });
      if (error !== undefined || data === undefined) {
        return { items: [] as Array<Record<string, unknown>>, total: 0 };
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
    },
  });

  async function handleRestore(row: Record<string, unknown>) {
    const objectId = Number(row.object_id ?? 0);
    const revisionId = Number(row.revision_id ?? row.id ?? 0);
    if (!objectId || !revisionId) return;
    if (
      !window.confirm(
        `确认将 ${kind} #${objectId} 恢复到修订版本 #${revisionId}？`,
      )
    ) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await restoreMutation.mutateAsync({ kind, objectId, revisionId });
      setNotice(`已恢复 ${kind} #${objectId} 至修订版本 #${revisionId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复配置版本失败');
    }
  }

  const items = historyQuery.data?.items ?? [];
  const total = historyQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="space-y-4">
      {notice ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          {notice}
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
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="配置对象类型"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => {
                setKind(e.target.value as ConfigKind);
                setPage(1);
              }}
              value={kind}
            >
              <option value="repository">项目仓库配置</option>
              <option value="model_profile">评审模型配置</option>
              <option value="notification_target">飞书通知机器人</option>
            </select>

            <select
              aria-label="变更动作筛选"
              className="h-9 rounded-lg border border-input bg-surface px-2.5 text-xs"
              onChange={(e) => {
                setAction(e.target.value as ConfigAction);
                setPage(1);
              }}
              value={action}
            >
              <option value="">全部动作</option>
              <option value="baseline">基线</option>
              <option value="created">创建</option>
              <option value="updated">更新</option>
              <option value="deleted">删除</option>
            </select>

            <Input
              aria-label="对象 ID"
              className="h-9 w-36 text-xs"
              onChange={(e) => {
                setObjectIdInput(e.target.value);
                setPage(1);
              }}
              placeholder="对象 ID"
              value={objectIdInput}
            />
          </div>

          {historyQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">
              当前筛选条件下暂无配置修订记录。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>修订 ID</TableHead>
                  <TableHead>对象 ID</TableHead>
                  <TableHead>动作</TableHead>
                  <TableHead>操作人 / 时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => {
                  const revId = Number(row.revision_id ?? row.id ?? 0);
                  return (
                    <TableRow key={revId}>
                      <TableCell className="font-mono text-xs">
                        #{revId}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        #{String(row.object_id ?? '—')}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {String(row.action ?? 'updated')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted">
                        {String(row.actor ?? '系统')} ·{' '}
                        {String(row.created_at ?? '')}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            onClick={() => setDetailRow(row)}
                            size="sm"
                            variant="ghost"
                          >
                            <Eye className="mr-1 size-3.5" />
                            快照
                          </Button>
                          {session.canEdit ? (
                            <Button
                              disabled={restoreMutation.isPending}
                              onClick={() => void handleRestore(row)}
                              size="sm"
                              variant="outline"
                            >
                              <RotateCcw className="mr-1 size-3" />
                              恢复
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
            <span>
              共 {total} 条修订 · 第 {page} / {totalPages} 页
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
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                size="sm"
                variant="outline"
              >
                下一页
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Sheet
        onOpenChange={(open) => {
          if (!open) setDetailRow(null);
        }}
        open={Boolean(detailRow)}
      >
        <SheetContent className="max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              配置快照详情 #
              {String(detailRow?.revision_id ?? detailRow?.id ?? '')}
            </SheetTitle>
            <SheetDescription>脱敏后的配置变更快照内容。</SheetDescription>
          </SheetHeader>
          <pre className="overflow-auto rounded-lg bg-secondary/30 p-3 font-mono text-[11px]">
            {JSON.stringify(detailRow, null, 2)}
          </pre>
        </SheetContent>
      </Sheet>
    </div>
  );
}
