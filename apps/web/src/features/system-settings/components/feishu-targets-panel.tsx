'use client';

import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  useCreateNotificationTargetMutation,
  useDeleteNotificationTargetMutation,
  useTestFeishuTargetMutation,
  useUpdateNotificationTargetMutation,
} from '../api/mutations';
import {
  notificationTargetsQuery,
  settingsConnectionChecksQuery,
} from '../api/queries';

/** 飞书通知目标管理面板：1:1 对齐 8781 卡片网格、搜索、关联项目列表、连通状态与编辑弹窗内测试发送。 */
export function FeishuTargetsPanel({ canEdit }: { canEdit: boolean }) {
  const query = useQuery(notificationTargetsQuery());
  const checksQuery = useQuery(settingsConnectionChecksQuery());
  const createTarget = useCreateNotificationTargetMutation();
  const updateTarget = useUpdateNotificationTargetMutation();
  const deleteTarget = useDeleteNotificationTargetMutation();
  const testTarget = useTestFeishuTargetMutation();

  const [keyword, setKeyword] = useState('');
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
  const targets = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return allTargets;
    return allTargets.filter((item) =>
      String(item.name ?? '')
        .toLowerCase()
        .includes(kw),
    );
  }, [allTargets, keyword]);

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

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">
          飞书通知机器人（{allTargets.length}）
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="筛选飞书机器人"
            className="h-8 w-44 text-xs"
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索配置名称…"
            value={keyword}
          />
          {canEdit ? (
            <Button onClick={openCreate} size="sm">
              <Plus className="mr-1 size-3.5" />
              新增机器人
            </Button>
          ) : null}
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

        {query.isPending ? (
          <Skeleton className="h-28 w-full" />
        ) : targets.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            暂无符合条件的飞书机器人配置。
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {targets.map((item) => {
              const id = Number(item.id);
              const targetName = String(item.name ?? `飞书 #${id}`);
              const hasSecret = Boolean(
                item.has_signing_secret ?? item.signing_secret_configured,
              );
              const repoCount = Number(item.repository_count ?? 0);
              const repoNames = Array.isArray(item.repository_names)
                ? (item.repository_names as string[])
                : [];
              const latestCheck = latestCheckByTarget.get(id);
              const chkStatus = String(latestCheck?.status ?? '');
              const chkPassed =
                chkStatus === 'passed' ||
                chkStatus === 'ok' ||
                chkStatus === 'succeeded';

              return (
                <div
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface p-4 text-xs"
                  key={id}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm font-semibold text-foreground">
                        {targetName}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={hasSecret ? 'success' : 'secondary'}>
                          {hasSecret ? '已配置签名' : '未启用签名'}
                        </Badge>
                        {latestCheck ? (
                          <Badge
                            variant={
                              chkPassed
                                ? 'success'
                                : chkStatus === 'failed'
                                  ? 'destructive'
                                  : 'outline'
                            }
                          >
                            {chkPassed
                              ? '连通通过'
                              : chkStatus === 'failed'
                                ? '发送失败'
                                : chkStatus}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="space-y-1.5 rounded-lg bg-secondary/25 px-2.5 py-2 text-[11px] text-muted">
                      <div className="flex justify-between gap-2">
                        <span>关联项目数</span>
                        <span className="font-medium text-foreground">
                          {repoCount}
                        </span>
                      </div>
                      {repoNames.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {repoNames.slice(0, 4).map((rn) => (
                            <Badge key={rn} variant="outline">
                              {rn}
                            </Badge>
                          ))}
                          {repoNames.length > 4 ? (
                            <span>+{repoNames.length - 4}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 border-t border-border pt-2.5">
                    <Button
                      disabled={testTarget.isPending}
                      onClick={() =>
                        setTestConfirmTarget({ id, name: targetName })
                      }
                      size="sm"
                      variant="outline"
                    >
                      <Send className="mr-1 size-3" />
                      发送测试
                    </Button>
                    {canEdit ? (
                      <div className="flex items-center gap-1">
                        <Button
                          aria-label={`编辑飞书 ${targetName}`}
                          onClick={() => openEdit(item)}
                          size="sm"
                          variant="ghost"
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          aria-label={`删除飞书 ${targetName}`}
                          disabled={deleteTarget.isPending}
                          onClick={() =>
                            setDeleteConfirmTarget({ id, name: targetName })
                          }
                          size="sm"
                          variant="ghost"
                        >
                          <Trash2 className="size-3.5 text-danger" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {/* 新增/编辑弹窗（内置发送测试入口） */}
      <Dialog onOpenChange={setModalOpen} open={modalOpen}>
        <DialogContent className="max-w-[650px]">
          <DialogHeader>
            <DialogTitle>
              {editingId === null ? '新增飞书配置' : `编辑 ${name}`}
            </DialogTitle>
            <DialogDescription className="sr-only">
              配置用于接收评审通知的飞书通道。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleSave}>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="fs-name">
                配置名称
              </label>
              <Input
                id="fs-name"
                onChange={(e) => setName(e.target.value)}
                required
                value={name}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="fs-url">
                Webhook URL{editingId !== null ? '（留空沿用已保存地址）' : ''}
              </label>
              <SecretInput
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
            <div className="space-y-1">
              <label className="font-medium" htmlFor="fs-secret">
                签名密钥（可选）
              </label>
              <SecretInput
                disabled={clearSecret}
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
