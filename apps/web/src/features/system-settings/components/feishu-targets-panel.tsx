'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Pencil, Plus, Search, Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type ConnectionCheckRecord,
  ConnectionCheckStatus,
} from '@/components/shared/connection-check-status';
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
import {
  TableIconActions,
  TableIconButton,
  TableIconDivider,
} from '@/components/ui/icon-action';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { SegmentedNav } from '@/components/ui/segmented-nav';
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
  const [signature, setSignature] = useState<'all' | 'signed' | 'unsigned'>(
    'all',
  );
  const [openProjectsId, setOpenProjectsId] = useState<number | null>(null);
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
    <Card className="rounded-xl border-card-border p-4 sm:px-[18px]">
      {actionHost ? createPortal(createAction, actionHost) : null}
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-0 pt-0 pb-3.5">
        <SegmentedNav
          ariaLabel="飞书签名状态筛选"
          items={[
            { value: 'all', label: '全部', count: allTargets.length },
            { value: 'signed', label: '已配签名', count: signedCount },
            {
              value: 'unsigned',
              label: '未配签名',
              count: allTargets.length - signedCount,
            },
          ]}
          onChange={(val) => {
            setSignature(val as 'all' | 'signed' | 'unsigned');
            setPage(1);
          }}
          value={signature}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-[268px]">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle"
            />
            <Input
              aria-label="搜索飞书配置"
              className="h-9 w-full rounded-[7px] border-input bg-surface pl-8 text-[13px]"
              onChange={(event) => {
                setKeyword(event.target.value);
                setPage(1);
              }}
              placeholder="通道名称或关联项目"
              value={keyword}
            />
          </div>
          {actionHost === undefined ? createAction : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 p-0">
        {notice ? (
          <div className="rounded-lg border border-success-border bg-success-soft px-3 py-2 text-xs text-success">
            {notice}
          </div>
        ) : null}
        {errorMsg ? (
          <div
            className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger"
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
            const targetName = String(target.name ?? `飞书 #${id}`);
            const signed = hasSigningSecret(target);
            const linked = projects.filter(
              (project) => project.targetId === id,
            );
            const check = latestCheckByTarget.get(id) as
              | ConnectionCheckRecord
              | undefined;
            return (
              <article
                className="space-y-3 rounded-lg border border-border bg-surface p-3.5"
                key={id}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="break-words font-semibold">{targetName}</h2>
                  {signed ? (
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#247357]">
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-[#22c55e]"
                      />
                      已配签名
                    </span>
                  ) : (
                    <Badge variant="warning">未配签名</Badge>
                  )}
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {linked.length ? (
                      linked.slice(0, 2).map((project) => (
                        <span
                          className="max-w-full truncate rounded-[5px] border border-[#e8eaed] bg-[#f5f6f8] px-2 py-0.5 font-mono text-[12.5px] text-[#374151]"
                          key={String(project.id)}
                          title={project.name}
                        >
                          {project.name}
                        </span>
                      ))
                    ) : (
                      <span className="text-subtle">
                        {projectsQuery.isSuccess
                          ? '尚未关联项目'
                          : '关联项目待确认'}
                      </span>
                    )}
                    {linked.length > 2 ? (
                      <span className="inline-flex h-6 items-center rounded-[5px] border border-[#d6e4ff] bg-[#f0f5ff] px-[7px] text-xs font-medium text-accent">
                        +{linked.length - 2}
                      </span>
                    ) : null}
                  </div>
                  <ConnectionCheckStatus check={check} dotUntested hideTime />
                </div>
                <div className="flex items-center justify-end border-t border-border pt-2.5">
                  <TableIconActions>
                    <TableIconButton
                      disabled={testTarget.isPending}
                      hint="测试通知"
                      icon={<Activity className="size-[15px]" />}
                      label={`测试通知 ${targetName}`}
                      onClick={() =>
                        setTestConfirmTarget({ id, name: targetName })
                      }
                    />
                    {canEdit ? (
                      <>
                        <TableIconButton
                          hint="编辑飞书通道"
                          icon={<Pencil className="size-[15px]" />}
                          label={`编辑 ${targetName}`}
                          onClick={() => openEdit(target)}
                        />
                        <TableIconDivider />
                        <TableIconButton
                          disabled={deleteTarget.isPending}
                          hint="删除飞书通道"
                          icon={<Trash2 className="size-[15px]" />}
                          label={`删除 ${targetName}`}
                          onClick={() =>
                            setDeleteConfirmTarget({ id, name: targetName })
                          }
                          tone="danger"
                        />
                      </>
                    ) : null}
                  </TableIconActions>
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

        <div className="hidden overflow-x-auto md:block">
          <Table
            aria-busy={query.isFetching}
            className="min-w-[640px] table-fixed bg-surface"
          >
            <TableHeader>
              <TableRow>
                <TableHead className="w-[22%]">飞书通道</TableHead>
                <TableHead className="w-[17%]">签名</TableHead>
                <TableHead className="w-[29%]">关联项目</TableHead>
                <TableHead className="w-[18%]">连接测试</TableHead>
                <TableHead className="w-[132px] text-left">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((target) => {
                const id = Number(target.id);
                const targetName = String(target.name ?? `飞书 #${id}`);
                const hasSecret = hasSigningSecret(target);
                const linked = projects.filter(
                  (project) => project.targetId === id,
                );
                const restCount = Math.max(0, linked.length - 2);
                const check = latestCheckByTarget.get(id) as
                  | ConnectionCheckRecord
                  | undefined;
                const popoverOpen = openProjectsId === id;

                return (
                  <TableRow key={id}>
                    <TableCell
                      className="truncate text-[13.5px] font-semibold"
                      title={targetName}
                    >
                      {targetName}
                    </TableCell>
                    <TableCell>
                      {hasSecret ? (
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#247357]">
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-[#22c55e]"
                          />
                          已配签名
                        </span>
                      ) : (
                        <Badge variant="warning">未配签名</Badge>
                      )}
                    </TableCell>
                    <TableCell className="relative">
                      {linked.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {linked.slice(0, 2).map((project) => (
                            <span
                              className="max-w-[160px] truncate rounded-[5px] border border-[#e8eaed] bg-[#f5f6f8] px-2 py-0.5 font-mono text-[12.5px] text-[#374151]"
                              key={String(project.id)}
                              title={project.name}
                            >
                              {project.name}
                            </span>
                          ))}
                          {restCount > 0 ? (
                            <div className="relative inline-block">
                              <button
                                aria-expanded={popoverOpen}
                                aria-label={`查看全部 ${linked.length} 个关联项目`}
                                className="inline-flex h-6 items-center rounded-[5px] border border-[#d6e4ff] bg-[#f0f5ff] px-[7px] text-xs font-medium text-accent transition-colors hover:bg-[#e6f0ff]"
                                onClick={() =>
                                  setOpenProjectsId(popoverOpen ? null : id)
                                }
                                type="button"
                              >
                                +{restCount}
                              </button>
                              {popoverOpen ? (
                                <div className="absolute top-full left-0 z-30 mt-1.5 w-64 rounded-lg border border-border bg-surface p-3 shadow-[0_12px_32px_rgb(0_0_0/0.12)]">
                                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-foreground">
                                    <span>全部关联项目（{linked.length}）</span>
                                    <button
                                      aria-label="关闭关联项目列表"
                                      className="text-muted hover:text-foreground"
                                      onClick={() => setOpenProjectsId(null)}
                                      type="button"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                  <ul className="max-h-[220px] space-y-1 overflow-y-auto font-mono text-xs text-[#374151]">
                                    {linked.map((project) => (
                                      <li
                                        className="truncate rounded bg-[#f5f6f8] px-2 py-1"
                                        key={String(project.id)}
                                        title={project.name}
                                      >
                                        {project.name}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : Number(target.repository_count) > 0 ? (
                        <span className="text-[13px] text-foreground tabular-nums">
                          {String(target.repository_count)} 个项目
                        </span>
                      ) : (
                        <span className="text-[13px] text-subtle">
                          {projectsQuery.isSuccess
                            ? '尚未关联项目'
                            : '关联项目待确认'}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <ConnectionCheckStatus
                        check={check}
                        dotUntested
                        hideTime
                      />
                    </TableCell>
                    <TableCell className="text-left">
                      <TableIconActions>
                        <TableIconButton
                          disabled={testTarget.isPending}
                          hint="测试通知"
                          icon={<Activity className="size-[15px]" />}
                          label={`测试通知 ${targetName}`}
                          onClick={() =>
                            setTestConfirmTarget({ id, name: targetName })
                          }
                        />
                        {canEdit ? (
                          <>
                            <TableIconButton
                              hint="编辑飞书通道"
                              icon={<Pencil className="size-[15px]" />}
                              label={`编辑 ${targetName}`}
                              onClick={() => openEdit(target)}
                            />
                            <TableIconDivider />
                            <TableIconButton
                              disabled={deleteTarget.isPending}
                              hint="删除飞书通道"
                              icon={<Trash2 className="size-[15px]" />}
                              label={`删除 ${targetName}`}
                              onClick={() =>
                                setDeleteConfirmTarget({ id, name: targetName })
                              }
                              tone="danger"
                            />
                          </>
                        ) : null}
                      </TableIconActions>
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
        <p className="mt-3 border-t border-border pt-2.5 text-[12.5px] text-subtle">
          测试通知会向选定的飞书群发送消息，发送前请核对目标通道。
        </p>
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
            <DialogTitle>向真实群发送测试消息？</DialogTitle>
            <DialogDescription>
              将向“{testConfirmTarget?.name}”发送一条真实测试消息。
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
