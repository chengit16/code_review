'use client';

import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useCreateNotificationTargetMutation,
  useDeleteNotificationTargetMutation,
  useTestFeishuTargetMutation,
  useUpdateNotificationTargetMutation,
} from '../api/mutations';
import { notificationTargetsQuery } from '../api/queries';

/** 飞书通知目标管理面板：支持增删改、签名密钥清空与真实测试消息发送。 */
export function FeishuTargetsPanel({ canEdit }: { canEdit: boolean }) {
  const query = useQuery(notificationTargetsQuery());
  const createTarget = useCreateNotificationTargetMutation();
  const updateTarget = useUpdateNotificationTargetMutation();
  const deleteTarget = useDeleteNotificationTargetMutation();
  const testTarget = useTestFeishuTargetMutation();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingHasSecret, setEditingHasSecret] = useState(false);
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [signingSecret, setSigningSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targets = query.data ?? [];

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

  async function handleTest(targetId: number, targetName: string) {
    if (!window.confirm(`确认向飞书群「${targetName}」发送一条测试消息？`)) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await testTarget.mutateAsync(targetId);
      setNotice(`已发送测试消息到「${targetName}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发送测试消息失败');
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">
          飞书通知机器人（{targets.length}）
        </CardTitle>
        {canEdit ? (
          <Button onClick={openCreate} size="sm">
            <Plus className="mr-1 size-3.5" />
            新增机器人
          </Button>
        ) : null}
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
          <Skeleton className="h-24 w-full" />
        ) : targets.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            暂无飞书机器人配置。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>签名校验</TableHead>
                  <TableHead>关联项目数</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((item) => {
                  const id = Number(item.id);
                  const targetName = String(item.name ?? `飞书 #${id}`);
                  const hasSecret = Boolean(
                    item.has_signing_secret ?? item.signing_secret_configured,
                  );
                  return (
                    <TableRow key={id}>
                      <TableCell className="font-medium text-foreground">
                        {targetName}
                      </TableCell>
                      <TableCell>
                        <Badge variant={hasSecret ? 'success' : 'secondary'}>
                          {hasSecret ? '已配置签名' : '未启用签名'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted">
                        {Number(item.repository_count ?? 0)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            disabled={testTarget.isPending}
                            onClick={() => void handleTest(id, targetName)}
                            size="sm"
                            variant="outline"
                          >
                            <Send className="mr-1 size-3" />
                            发送测试
                          </Button>
                          {canEdit ? (
                            <>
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
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `确认删除飞书机器人「${targetName}」？`,
                                    )
                                  ) {
                                    deleteTarget.mutate(id);
                                  }
                                }}
                                size="sm"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-danger" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <Dialog onOpenChange={setModalOpen} open={modalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingId === null
                ? '新增飞书机器人'
                : `编辑飞书机器人 #${editingId}`}
            </DialogTitle>
            <DialogDescription>
              配置自定义机器人 Webhook 地址与可选签名校验密钥。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleSave}>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="fs-name">
                机器人名称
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
              <Input
                id="fs-url"
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder={
                  editingId !== null
                    ? '留空沿用已有 Webhook 地址'
                    : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                }
                required={editingId === null}
                type="password"
                value={webhookUrl}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="fs-secret">
                签名密钥（可选）
              </label>
              <Input
                disabled={clearSecret}
                id="fs-secret"
                onChange={(e) => setSigningSecret(e.target.value)}
                placeholder={
                  editingId !== null ? '留空保留原密钥' : '可选签名校验密钥'
                }
                type="password"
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
            <DialogFooter>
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
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
