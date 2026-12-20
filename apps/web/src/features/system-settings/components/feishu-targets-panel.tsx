'use client';

import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ListPagination } from '@/components/shared/list-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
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
  useCreateNotificationTargetMutation,
  useDeleteNotificationTargetMutation,
  useTestFeishuTargetMutation,
  useUpdateNotificationTargetMutation,
} from '../api/mutations';
import {
  notificationTargetProjectsQuery,
  notificationTargetsQuery,
  settingsConnectionChecksQuery,
} from '../api/queries';

function hasSigningSecret(item: Record<string, unknown>) {
  return Boolean(item.has_signing_secret ?? item.signing_secret_configured);
}

export function FeishuTargetsPanel({
  actionHost,
  canEdit,
}: {
  actionHost?: HTMLDivElement | null;
  canEdit: boolean;
}) {
  const query = useQuery(notificationTargetsQuery());
  const projectsQuery = useQuery(notificationTargetProjectsQuery());
  const checksQuery = useQuery(settingsConnectionChecksQuery());
  const createTarget = useCreateNotificationTargetMutation();
  const updateTarget = useUpdateNotificationTargetMutation();
  const deleteTarget = useDeleteNotificationTargetMutation();
  const testTarget = useTestFeishuTargetMutation();

  const [keyword, setKeyword] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [signature, setSignature] = useState<'all' | 'signed' | 'unsigned'>(
    'all',
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [modalOpen, setModalOpen] = useState(false);
  const [testConfirmTarget, setTestConfirmTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingHasSecret, setEditingHasSecret] = useState(false);
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [signingSecret, setSigningSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allTargets = query.data ?? [];
  const signedCount = allTargets.filter(hasSigningSecret).length;
  const projects = projectsQuery.data ?? [];
  const targets = allTargets.filter((target) => {
    const signed = hasSigningSecret(target);
    if (signature !== 'all' && signed !== (signature === 'signed'))
      return false;
    const names = projects
      .filter((project) => project.targetId === target.id)
      .map((project) => project.name);
    return [target.name, ...names]
      .join(' ')
      .toLowerCase()
      .includes(keyword.trim().toLowerCase());
  });
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(targets.length / pageSize)),
  );
  const rows = targets.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const latestCheckByTarget = useMemo(() => {
    const map = new Map<number, Record<string, unknown>>();
    for (const chk of checksQuery.data ?? []) {
      if (String(chk.kind ?? '') !== 'feishu') continue;
      const tid = Number(chk.notification_target_id ?? 0);
      if (tid > 0 && !map.has(tid)) map.set(tid, chk);
    }
    return map;
  }, [checksQuery.data]);

  function openCreate() {
    setEditingId(null);
    setEditingHasSecret(false);
    setName('');
    setWebhookUrl('');
    setSigningSecret('');
    setClearSecret(false);
    setErrorMsg(null);
    setModalOpen(true);
  }

  function openEdit(item: Record<string, unknown>) {
    setEditingId(Number(item.id));
    setEditingHasSecret(
      Boolean(item.has_signing_secret ?? item.signing_secret_configured),
    );
    setName(String(item.name ?? ''));
    setWebhookUrl('');
    setSigningSecret('');
    setClearSecret(false);
    setErrorMsg(null);
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      if (editingId === null) {
        await createTarget.mutateAsync({
          name: name.trim(),
          webhook_url: webhookUrl.trim(),
          ...(signingSecret.trim()
            ? { signing_secret: signingSecret.trim() }
            : {}),
        });
        setNotice('已新增飞书通知机器人');
      } else {
        await updateTarget.mutateAsync({
          targetId: editingId,
          body: {
            name: name.trim(),
            ...(webhookUrl.trim() ? { webhook_url: webhookUrl.trim() } : {}),
            ...(clearSecret
              ? { signing_secret: '' }
              : signingSecret.trim()
                ? { signing_secret: signingSecret.trim() }
                : {}),
          },
        });
        setNotice('飞书通知目标已更新');
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存飞书通知失败');
    }
  }

  async function confirmTest() {
    if (!testConfirmTarget) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await testTarget.mutateAsync(testConfirmTarget.id);
      setNotice(`已发送测试消息到「${testConfirmTarget.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发送测试消息失败');
    } finally {
      setTestConfirmTarget(null);
    }
  }

  async function confirmDelete() {
    if (!deleteConfirmTarget) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteTarget.mutateAsync(deleteConfirmTarget.id);
      setNotice(`已删除飞书机器人「${deleteConfirmTarget.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除飞书机器人失败');
    } finally {
      setDeleteConfirmTarget(null);
    }
  }

  const createAction = canEdit ? (
    <Button className="h-10 px-4" onClick={openCreate} size="sm">
      <Plus className="size-4" />
      新增飞书配置
    </Button>
  ) : null;

  return (
    <Card className="border-0 bg-transparent p-0">
      {actionHost ? createPortal(createAction, actionHost) : null}
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部', allTargets.length],
              ['signed', '已配签名', signedCount],
              ['unsigned', '未配签名', allTargets.length - signedCount],
            ] as const
          ).map(([value, label, count]) => (
            <Button
              aria-pressed={value === signature}
              key={value}
              onClick={() => {
                setSignature(value);
                setPage(1);
              }}
              size="sm"
              variant={value === signature ? 'default' : 'outline'}
            >
              {label} <span className="opacity-75">{count}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex w-full items-center gap-2 sm:w-auto"
            onSubmit={(event) => {
              event.preventDefault();
              setKeyword(searchDraft);
              setPage(1);
            }}
          >
            <Input
              aria-label="搜索飞书配置"
              className="h-10 min-w-0 flex-1 rounded-md border-input bg-surface text-sm sm:w-56"
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="搜索通道名或关联项目"
              value={searchDraft}
            />
            <Button size="sm" type="submit" variant="outline">
              搜索
            </Button>
          </form>
          {actionHost === undefined ? createAction : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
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

        {query.isError ? (
          <p className="text-sm text-danger" role="alert">
            {parseProblemDetails(query.error).message}
          </p>
        ) : null}
        <section
          className="space-y-3 md:hidden"
          aria-label="飞书通知卡片"
          aria-busy={query.isFetching}
        >
          {rows.map((target) => {
            const id = Number(target.id);
            const name = String(target.name ?? `飞书 #${id}`);
            const signed = hasSigningSecret(target);
            const linked = projects.filter(
              (project) => project.targetId === id,
            );
            const status = String(latestCheckByTarget.get(id)?.status ?? '');
            return (
              <article
                className="space-y-3 rounded-lg border border-border bg-surface p-3.5"
                key={id}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="break-words font-semibold">{name}</h2>
                  <div className="flex gap-1">
                    <Badge variant={signed ? 'success' : 'secondary'}>
                      {signed ? '已配签名' : '未配签名'}
                    </Badge>
                    <Badge>
                      {linked.length || Number(target.repository_count ?? 0)}{' '}
                      个项目
                    </Badge>
                  </div>
                </div>
                <dl className="space-y-2 rounded-lg bg-secondary/60 p-3 text-xs">
                  <div>
                    <dt className="text-muted">关联项目</dt>
                    <dd className="mt-1">
                      {linked.length
                        ? linked.map((project) => project.name).join('、')
                        : projectsQuery.isSuccess
                          ? '尚未关联项目'
                          : '关联项目待确认'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">最近连接测试</dt>
                    <dd className="mt-1">
                      {['passed', 'ok', 'succeeded'].includes(status)
                        ? '连通通过'
                        : status === 'failed'
                          ? '发送失败'
                          : status || '尚未测试'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Button
                    className="h-10"
                    disabled={testTarget.isPending}
                    onClick={() => setTestConfirmTarget({ id, name })}
                    variant="outline"
                  >
                    <Send className="size-4" /> 测试通知
                  </Button>
                  {canEdit ? (
                    <div className="flex gap-3">
                      <button
                        className="text-sm text-accent hover:underline"
                        onClick={() => openEdit(target)}
                        type="button"
                      >
                        编辑
                      </button>
                      <button
                        className="text-sm text-danger hover:underline"
                        disabled={deleteTarget.isPending}
                        onClick={() => setDeleteConfirmTarget({ id, name })}
                        type="button"
                      >
                        删除
                      </button>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
          {!rows.length ? (
            <p className="rounded-lg bg-surface py-8 text-center text-sm text-muted">
              {query.isPending ? '正在读取飞书配置…' : '暂无符合条件的飞书配置'}
            </p>
          ) : null}
        </section>
        <div className="hidden md:block">
          <Table aria-busy={query.isFetching} className="bg-surface min-w-160">
            <TableHeader className="bg-secondary/35">
              <TableRow>
                <TableHead>飞书通道</TableHead>
                <TableHead>签名</TableHead>
                <TableHead>关联项目</TableHead>
                <TableHead>最近连接测试</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((target) => {
                const id = Number(target.id);
                const name = String(target.name ?? `飞书 #${id}`);
                const hasSecret = hasSigningSecret(target);
                const linked = projects.filter(
                  (project) => project.targetId === id,
                );
                const status = String(
                  latestCheckByTarget.get(id)?.status ?? '',
                );
                const tested = ['passed', 'ok', 'succeeded'].includes(status);

                return (
                  <TableRow key={id}>
                    <TableCell className="font-semibold">{name}</TableCell>
                    <TableCell>
                      <Badge variant={hasSecret ? 'success' : 'secondary'}>
                        {hasSecret ? '已配签名' : '未配签名'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {linked.length ? (
                        <div className="space-y-1">
                          {linked.slice(0, 3).map((project) => (
                            <p key={String(project.id)}>{project.name}</p>
                          ))}
                          {linked.length > 3 ? (
                            <details>
                              <summary className="cursor-pointer">
                                其余 {linked.length - 3} 个项目
                              </summary>
                              {linked.slice(3).map((project) => (
                                <p key={String(project.id)}>{project.name}</p>
                              ))}
                            </details>
                          ) : null}
                        </div>
                      ) : Number(target.repository_count) > 0 ? (
                        `${String(target.repository_count)} 个项目`
                      ) : projectsQuery.isSuccess ? (
                        '尚未关联项目'
                      ) : (
                        '关联项目待确认'
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {status ? (
                        <Badge
                          variant={
                            tested
                              ? 'success'
                              : status === 'failed'
                                ? 'destructive'
                                : 'outline'
                          }
                        >
                          {tested
                            ? '连通通过'
                            : status === 'failed'
                              ? '发送失败'
                              : status}
                        </Badge>
                      ) : (
                        <span className="text-muted">尚未测试</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          disabled={testTarget.isPending}
                          onClick={() => setTestConfirmTarget({ id, name })}
                          size="sm"
                          variant="outline"
                        >
                          <Send className="size-3.5" />
                          测试通知
                        </Button>
                        {canEdit ? (
                          <>
                            <Button
                              aria-label={`编辑飞书 ${name}`}
                              onClick={() => openEdit(target)}
                              size="sm"
                              variant="ghost"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <details>
                              <summary
                                aria-label={`${name} 更多操作`}
                                className="cursor-pointer list-none rounded px-2 py-1 hover:bg-secondary"
                              >
                                ⋯
                              </summary>
                              <Button
                                disabled={deleteTarget.isPending}
                                onClick={() =>
                                  setDeleteConfirmTarget({ id, name })
                                }
                                size="sm"
                                variant="ghost"
                              >
                                删除
                              </Button>
                            </details>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length ? (
                <TableRow>
                  <TableCell
                    className="py-8 text-center text-xs text-muted"
                    colSpan={5}
                  >
                    {query.isPending
                      ? '正在读取飞书配置…'
                      : '暂无符合条件的飞书配置'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
        <ListPagination
          compact
          disabled={!query.isSuccess}
          label="飞书配置分页"
          onPage={setPage}
          onPageSize={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          page={currentPage}
          pageSize={pageSize}
          total={query.isSuccess ? targets.length : undefined}
        />
      </CardContent>

      {/* 新增/编辑弹窗（内置发送测试入口） */}
      <Dialog onOpenChange={setModalOpen} open={modalOpen}>
        <DialogContent className="min-h-[min(402px,calc(100dvh-20px))] max-h-[calc(100dvh-20px)] max-w-[650px] gap-0 rounded-lg p-0">
          <DialogHeader className="border-b border-border px-6 py-6 pr-14">
            <DialogTitle>
              {editingId === null ? '新增飞书配置' : `编辑 ${name}`}
            </DialogTitle>
            <DialogDescription className="sr-only">
              配置用于接收评审通知的飞书通道。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4 px-6 pt-3 pb-6 text-sm"
            onSubmit={handleSave}
          >
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="fs-name">
                配置名称
              </label>
              <Input
                className="h-10 rounded-md border-input bg-surface"
                id="fs-name"
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：研发群通知"
                required
                value={name}
              />
            </div>
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="fs-url">
                Webhook URL{editingId !== null ? '（留空沿用已保存地址）' : ''}
              </label>
              <SecretInput
                className="h-10 rounded-md border-input bg-surface"
                id="fs-url"
                secretLabel=" Webhook URL"
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder={
                  editingId !== null
                    ? '留空沿用已有 Webhook 地址'
                    : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                }
                required={editingId === null}
                value={webhookUrl}
              />
            </div>
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="fs-secret">
                签名密钥
              </label>
              <SecretInput
                disabled={clearSecret}
                className="h-10 rounded-md border-input bg-surface"
                id="fs-secret"
                secretLabel="签名密钥"
                onChange={(e) => setSigningSecret(e.target.value)}
                placeholder={
                  editingId !== null ? '留空保留原密钥' : '可选签名校验密钥'
                }
                value={signingSecret}
              />
            </div>
            {editingId !== null && editingHasSecret ? (
              <label className="flex items-center gap-1.5">
                <input
                  checked={clearSecret}
                  onChange={(e) => setClearSecret(e.target.checked)}
                  type="checkbox"
                />
                清空已有签名密钥（关闭签名校验）
              </label>
            ) : null}
            <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
              <div>
                {editingId !== null ? (
                  <Button
                    disabled={testTarget.isPending}
                    onClick={() =>
                      setTestConfirmTarget({
                        id: editingId,
                        name: name || `飞书 #${editingId}`,
                      })
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Send className="mr-1 size-3" />
                    发送测试消息
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={() => setModalOpen(false)}
                  type="button"
                  variant="outline"
                >
                  取消
                </Button>
                <Button
                  disabled={createTarget.isPending || updateTarget.isPending}
                  type="submit"
                >
                  保存通知通道
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 发送测试确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setTestConfirmTarget(null);
        }}
        open={testConfirmTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              向「{testConfirmTarget?.name}」发送测试消息？
            </DialogTitle>
            <DialogDescription>
              将向该飞书机器人所在群发送一条真实的连通测试卡片消息。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setTestConfirmTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={testTarget.isPending}
              onClick={() => void confirmTest()}
              type="button"
            >
              确认发送
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setDeleteConfirmTarget(null);
        }}
        open={deleteConfirmTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              删除飞书机器人「{deleteConfirmTarget?.name}」？
            </DialogTitle>
            <DialogDescription>
              删除后关联项目的飞书群通知将停止发送。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteConfirmTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteTarget.isPending}
              onClick={() => void confirmDelete()}
              type="button"
              variant="destructive"
            >
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
