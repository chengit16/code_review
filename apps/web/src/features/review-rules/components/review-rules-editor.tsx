'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  History,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { useUnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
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
import type { ReviewRuleEntry } from '@/lib/legacy-api-client';
import {
  useDeleteReviewRulesMutation,
  useEnqueueRulePreviewMutation,
  useRestoreReviewRuleRevisionMutation,
  useSaveReviewRulesMutation,
} from '../api/mutations';
import {
  reviewRulePreviewsQuery,
  reviewRuleRevisionsQuery,
  reviewRulesOverviewQuery,
  reviewRulesRepositoriesQuery,
} from '../api/queries';

interface EditableRuleEntry extends ReviewRuleEntry {
  uid: string;
}

function parseLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 独立评审规则编辑器：1:1 对齐 8781 自上而下双栏（规则 + 280px 路径范围）、规则上下排序、粘性保存条、全局预览选仓与折叠历史。 */
export function ReviewRulesEditor() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const initialRepoParam = searchParams.get('repository');
  const draftPathParam = searchParams.get('draft_path');
  const draftRuleParam = searchParams.get('draft_rule');

  const [scope, setScope] = useState<string>(() =>
    initialRepoParam && /^\d+$/.test(initialRepoParam)
      ? initialRepoParam
      : 'global',
  );
  const [rules, setRules] = useState<EditableRuleEntry[]>([]);
  const [includeText, setIncludeText] = useState('');
  const [excludeText, setExcludeText] = useState('');
  const [previewRepoId, setPreviewRepoId] = useState('');
  const [previewPath, setPreviewPath] = useState('');
  const [previewOpen, setPreviewOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [restoreConfirmId, setRestoreConfirmId] = useState<number | null>(null);
  const draftAppliedRef = useRef(false);

  useUnsavedChangesGuard(dirty);

  const repositoryId = scope === 'global' ? null : Number(scope);

  const overviewQuery = useQuery(reviewRulesOverviewQuery());
  const repositoriesQuery = useQuery(reviewRulesRepositoriesQuery());
  const repositories = repositoriesQuery.data ?? [];

  const effectivePreviewRepoId =
    repositoryId ??
    (previewRepoId && /^\d+$/.test(previewRepoId)
      ? Number(previewRepoId)
      : (repositories[0]?.id ?? null));

  const revisionsQuery = useQuery(reviewRuleRevisionsQuery(repositoryId));
  const previewsQuery = useQuery({
    ...reviewRulePreviewsQuery(effectivePreviewRepoId ?? 0),
    enabled: effectivePreviewRepoId !== null && effectivePreviewRepoId > 0,
  });

  const saveMutation = useSaveReviewRulesMutation();
  const deleteMutation = useDeleteReviewRulesMutation();
  const restoreMutation = useRestoreReviewRuleRevisionMutation();
  const previewMutation = useEnqueueRulePreviewMutation();

  const activeDoc = useMemo(() => {
    const data = overviewQuery.data;
    if (!data) return null;
    if (repositoryId === null) {
      const globalRaw = (data.global ?? data.global_rule ?? null) as Record<
        string,
        unknown
      > | null;
      return (globalRaw?.content ?? globalRaw ?? null) as Record<
        string,
        unknown
      > | null;
    }
    const repoList = Array.isArray(data.repositories)
      ? (data.repositories as Array<Record<string, unknown>>)
      : [];
    const found = repoList.find(
      (item) => Number(item.repository_id ?? item.id) === repositoryId,
    );
    return (found?.content ??
      found?.rule_document ??
      found?.document ??
      found ??
      null) as Record<string, unknown> | null;
  }, [overviewQuery.data, repositoryId]);

  useEffect(() => {
    if (!overviewQuery.isSuccess) return;
    const doc = activeDoc ?? {};
    const rawRules = Array.isArray(doc.rules)
      ? (doc.rules as ReviewRuleEntry[])
      : [];
    setRules(
      rawRules.map((entry, idx) => ({
        uid: `rule-${scope}-${idx}-${entry.path}`,
        path: entry.path ?? '',
        rule: entry.rule ?? '',
        merge_system_rule: entry.merge_system_rule !== false,
      })),
    );
    setIncludeText(
      Array.isArray(doc.include) ? (doc.include as string[]).join('\n') : '',
    );
    setExcludeText(
      Array.isArray(doc.exclude) ? (doc.exclude as string[]).join('\n') : '',
    );
    setDirty(false);
  }, [activeDoc, overviewQuery.isSuccess, scope]);

  useEffect(() => {
    if (!draftPathParam && !draftRuleParam) {
      draftAppliedRef.current = false;
      return;
    }
    if (!overviewQuery.isSuccess || draftAppliedRef.current) return;

    draftAppliedRef.current = true;
    const draft: EditableRuleEntry = {
      uid: `draft-${Date.now()}`,
      path: draftPathParam ?? '**/*',
      rule: draftRuleParam ?? '',
      merge_system_rule: true,
    };
    setRules((previous) => [...previous, draft]);
    setDirty(true);
    setNotice('已从评审发现自动预填一条规则草稿，请核对后保存');
    const next = new URLSearchParams(searchParams.toString());
    next.delete('draft_path');
    next.delete('draft_rule');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [
    draftPathParam,
    draftRuleParam,
    overviewQuery.isSuccess,
    pathname,
    router,
    searchParams,
  ]);

  function applyScope(nextScope: string) {
    setScope(nextScope);
    const next = new URLSearchParams(searchParams.toString());
    if (nextScope === 'global') next.delete('repository');
    else next.set('repository', nextScope);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function addRuleRow() {
    setRules((prev) => [
      ...prev,
      {
        uid: `new-${Date.now()}-${prev.length}`,
        path: 'src/**/*',
        rule: '',
        merge_system_rule: true,
      },
    ]);
    setDirty(true);
  }

  function updateRuleRow(
    uid: string,
    patch: Partial<Omit<EditableRuleEntry, 'uid'>>,
  ) {
    setRules((prev) =>
      prev.map((row) => (row.uid === uid ? { ...row, ...patch } : row)),
    );
    setDirty(true);
  }

  function moveRuleRow(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= rules.length) return;
    setRules((prev) => {
      const next = [...prev];
      const current = next[index];
      const swap = next[targetIndex];
      if (!current || !swap) return prev;
      next[index] = swap;
      next[targetIndex] = current;
      return next;
    });
    setDirty(true);
  }

  function removeRuleRow(uid: string) {
    setRules((prev) => prev.filter((row) => row.uid !== uid));
    setDirty(true);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    const cleaned = rules
      .map((r) => ({
        path: r.path.trim(),
        rule: r.rule.trim(),
        merge_system_rule: r.merge_system_rule !== false,
      }))
      .filter((r) => r.path.length > 0 && r.rule.length > 0);
    try {
      await saveMutation.mutateAsync({
        repositoryId,
        body: {
          include: parseLines(includeText),
          exclude: parseLines(excludeText),
          rules: cleaned,
        },
      });
      setDirty(false);
      setNotice(
        repositoryId === null ? '全局评审规则已保存' : '项目专属评审规则已保存',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存评审规则失败');
    }
  }

  async function confirmDelete() {
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteMutation.mutateAsync(repositoryId);
      setDirty(false);
      setDeleteConfirmOpen(false);
      setNotice('规则已清空并回退上级规则');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除规则失败');
    }
  }

  async function confirmRestore() {
    if (!restoreConfirmId) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await restoreMutation.mutateAsync({
        repositoryId,
        revisionId: restoreConfirmId,
      });
      setDirty(false);
      setRestoreConfirmId(null);
      setNotice(`已恢复到版本 #${restoreConfirmId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复版本失败');
    }
  }

  async function handlePreview(event: React.FormEvent) {
    event.preventDefault();
    if (!effectivePreviewRepoId || !previewPath.trim()) return;
    setErrorMsg(null);
    try {
      await previewMutation.mutateAsync({
        repositoryId: effectivePreviewRepoId,
        filePath: previewPath.trim(),
      });
      setNotice(`已触发 ${previewPath.trim()} 的规则匹配预览`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '触发规则预览失败');
    }
  }

  const revisions = revisionsQuery.data ?? [];
  const previews = previewsQuery.data ?? [];

  return (
    <div className="space-y-4">
      {/* 优先级说明与范围切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-xs">
        <div className="space-y-0.5">
          <div className="font-medium text-foreground">
            四级规则生效优先级：1. 项目页面规则 → 2. 仓库 rule.json → 3.
            全局页面规则 → 4. OCR 内置规则
          </div>
          <p className="text-muted">
            单条规则按上下顺序依次匹配，可使用上下移按钮调整优先级；勾选「合并内置规则」可在自定义规则基础上保留默认安全检查。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs font-medium" htmlFor="rule-scope-select">
            编辑范围
          </label>
          <select
            className="h-9 rounded-lg border border-input bg-surface px-3 text-xs"
            id="rule-scope-select"
            onChange={(e) => {
              const nextVal = e.target.value;
              if (dirty) {
                setPendingScope(nextVal);
                return;
              }
              applyScope(nextVal);
            }}
            value={scope}
          >
            <option value="global">全局默认规则</option>
            {repositories.map((repo) => (
              <option key={repo.id} value={String(repo.id)}>
                项目：{repo.name}
              </option>
            ))}
          </select>
        </div>
      </div>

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

      {overviewQuery.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <div className="space-y-4">
          {/* 主编辑区：左 1fr 路径规则列表 + 右 280px Include/Exclude */}
          <form className="space-y-4" onSubmit={handleSave}>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                  <CardTitle className="text-sm">
                    路径审查规则（{rules.length} 条）
                  </CardTitle>
                  {session.canEdit ? (
                    <Button
                      onClick={addRuleRow}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Plus className="mr-1 size-3.5" />
                      新增规则
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {rules.length === 0 ? (
                    <p className="py-6 text-center text-muted">
                      当前范围暂无自定义规则，点击「新增规则」添加。
                    </p>
                  ) : (
                    rules.map((entry, idx) => (
                      <div
                        className="space-y-2 rounded-lg border border-border bg-secondary/15 p-3"
                        key={entry.uid}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline">#{idx + 1}</Badge>
                          <Input
                            aria-label="规则路径匹配"
                            className="h-8 flex-1 font-mono text-xs"
                            disabled={!session.canEdit}
                            onChange={(e) =>
                              updateRuleRow(entry.uid, { path: e.target.value })
                            }
                            placeholder="路径 Glob，如 apps/api/**/*.ts"
                            value={entry.path}
                          />
                          <label className="flex items-center gap-1.5 text-xs">
                            <input
                              checked={entry.merge_system_rule !== false}
                              disabled={!session.canEdit}
                              onChange={(e) =>
                                updateRuleRow(entry.uid, {
                                  merge_system_rule: e.target.checked,
                                })
                              }
                              type="checkbox"
                            />
                            合并内置规则
                          </label>
                          {session.canEdit ? (
                            <div className="flex items-center gap-0.5">
                              <Button
                                aria-label="上移此条规则"
                                disabled={idx === 0}
                                onClick={() => moveRuleRow(idx, -1)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                <ArrowUp className="size-3.5" />
                              </Button>
                              <Button
                                aria-label="下移此条规则"
                                disabled={idx === rules.length - 1}
                                onClick={() => moveRuleRow(idx, 1)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                <ArrowDown className="size-3.5" />
                              </Button>
                              <Button
                                aria-label="删除此条规则"
                                onClick={() => removeRuleRow(entry.uid)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                <Trash2 className="size-3.5 text-danger" />
                              </Button>
                            </div>
                          ) : null}
                        </div>
                        <textarea
                          aria-label="规则内容"
                          className="min-h-28 w-full rounded-lg border border-input bg-surface px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent"
                          disabled={!session.canEdit}
                          onChange={(e) =>
                            updateRuleRow(entry.uid, { rule: e.target.value })
                          }
                          placeholder="描述该路径下的审查重点、规范约束或豁免说明…"
                          value={entry.rule}
                        />
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">
                      Include 生效白名单
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1.5 text-xs">
                    <p className="text-[11px] text-muted">
                      每行一条 Glob，留空表示全部源码文件参与评审。
                    </p>
                    <textarea
                      aria-label="Include 白名单"
                      className="min-h-32 w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                      disabled={!session.canEdit}
                      id="rule-include"
                      onChange={(e) => {
                        setIncludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="src/**/*"
                      value={includeText}
                    />
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Exclude 忽略清单</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1.5 text-xs">
                    <p className="text-[11px] text-muted">
                      每行一条 Glob，命中文件将跳过评审。
                    </p>
                    <textarea
                      aria-label="Exclude 忽略清单"
                      className="min-h-32 w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                      disabled={!session.canEdit}
                      id="rule-exclude"
                      onChange={(e) => {
                        setExcludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="**/*.generated.ts"
                      value={excludeText}
                    />
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* 粘性保存操作栏 */}
            {session.canEdit ? (
              <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/95 px-4 py-2.5 shadow-sm backdrop-blur">
                <div className="flex items-center gap-2 text-xs">
                  {dirty ? (
                    <Badge variant="warning">存在未保存的规则改动</Badge>
                  ) : (
                    <span className="text-muted">规则与线上已同步</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    disabled={deleteMutation.isPending}
                    onClick={() => setDeleteConfirmOpen(true)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    清空并回退上级规则
                  </Button>
                  <Button
                    disabled={saveMutation.isPending}
                    size="sm"
                    type="submit"
                  >
                    <Save className="mr-1.5 size-3.5" />
                    {saveMutation.isPending ? '保存中…' : '保存规则'}
                  </Button>
                </div>
              </div>
            ) : null}
          </form>

          {/* 可折叠：规则生效预览（全局范围支持任选目标项目验证） */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm">规则生效预览</CardTitle>
              <Button
                onClick={() => setPreviewOpen((prev) => !prev)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {previewOpen ? (
                  <ChevronUp className="size-4" />
                ) : (
                  <ChevronDown className="size-4" />
                )}
              </Button>
            </CardHeader>
            {previewOpen ? (
              <CardContent className="space-y-3 text-xs">
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={handlePreview}
                >
                  {repositoryId === null ? (
                    <select
                      aria-label="选择预览目标项目"
                      className="h-8 rounded-lg border border-input bg-surface px-2.5 text-xs"
                      onChange={(e) => setPreviewRepoId(e.target.value)}
                      value={String(effectivePreviewRepoId ?? '')}
                    >
                      {repositories.length === 0 ? (
                        <option value="">暂无已接入项目</option>
                      ) : null}
                      {repositories.map((repo) => (
                        <option key={repo.id} value={String(repo.id)}>
                          试跑项目：{repo.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <Input
                    aria-label="预览文件路径"
                    className="h-8 max-w-sm flex-1 text-xs"
                    onChange={(e) => setPreviewPath(e.target.value)}
                    placeholder="输入文件路径，如 src/app.ts"
                    value={previewPath}
                  />
                  <Button
                    disabled={
                      previewMutation.isPending ||
                      !previewPath.trim() ||
                      !effectivePreviewRepoId
                    }
                    size="sm"
                    type="submit"
                    variant="secondary"
                  >
                    <Play className="mr-1 size-3" />
                    触发匹配预览
                  </Button>
                </form>

                {previews.length === 0 ? (
                  <p className="text-muted">暂无预览记录。</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {previews.slice(0, 6).map((pv) => (
                      <div
                        className="space-y-1 rounded-lg border border-border px-3 py-2"
                        key={String(pv.id ?? pv.file_path)}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <code className="font-mono text-[11px]">
                            {String(pv.file_path ?? '')}
                          </code>
                          <Badge variant="outline">
                            {String(pv.status ?? 'pending')}
                          </Badge>
                        </div>
                        {pv.commit_sha ? (
                          <div className="font-mono text-[10px] text-muted">
                            SHA: {String(pv.commit_sha).slice(0, 12)}
                          </div>
                        ) : null}
                        {pv.error ? (
                          <p className="text-danger">{String(pv.error)}</p>
                        ) : null}
                        {pv.output ? (
                          <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded bg-secondary/40 p-2 font-mono text-[11px]">
                            {String(pv.output)}
                          </pre>
                        ) : pv.summary ? (
                          <p className="text-muted">{String(pv.summary)}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            ) : null}
          </Card>

          {/* 可折叠：修订历史（最多 50 条） */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <div className="flex items-center gap-2">
                <History className="size-4 text-muted" />
                <CardTitle className="text-sm">
                  修订历史（{revisions.length}）
                </CardTitle>
              </div>
              <Button
                onClick={() => setHistoryOpen((prev) => !prev)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {historyOpen ? (
                  <ChevronUp className="size-4" />
                ) : (
                  <ChevronDown className="size-4" />
                )}
              </Button>
            </CardHeader>
            {historyOpen ? (
              <CardContent className="space-y-2 text-xs">
                {revisions.length === 0 ? (
                  <p className="text-muted">暂无历史修订版本。</p>
                ) : (
                  revisions.slice(0, 50).map((rev) => {
                    const revId = Number(rev.id ?? rev.revision_id ?? 0);
                    const actionRaw = String(rev.action ?? 'saved');
                    const actionText =
                      actionRaw === 'deleted'
                        ? '已清空'
                        : actionRaw === 'restored'
                          ? `已恢复自 #${String(rev.restored_from ?? '')}`
                          : '已保存';
                    const contentObj =
                      rev.content && typeof rev.content === 'object'
                        ? (rev.content as Record<string, unknown>)
                        : null;
                    const revRules = Array.isArray(contentObj?.rules)
                      ? (contentObj.rules as Array<Record<string, unknown>>)
                      : [];
                    const revIncludes = Array.isArray(contentObj?.include)
                      ? (contentObj.include as string[])
                      : [];
                    const revExcludes = Array.isArray(contentObj?.exclude)
                      ? (contentObj.exclude as string[])
                      : [];

                    return (
                      <div
                        className="space-y-1.5 rounded-lg border border-border px-3 py-2"
                        key={revId}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">
                              版本 #{revId}
                            </span>
                            <Badge variant="outline">{actionText}</Badge>
                            {rev.actor ? (
                              <span className="text-muted">
                                {String(rev.actor)}
                              </span>
                            ) : null}
                            <span className="text-[11px] text-muted">
                              {String(rev.created_at ?? '')}
                            </span>
                          </div>
                          {session.canEdit && revId > 0 ? (
                            <Button
                              disabled={restoreMutation.isPending}
                              onClick={() => setRestoreConfirmId(revId)}
                              size="sm"
                              variant="outline"
                            >
                              <RotateCcw className="mr-1 size-3" />
                              恢复此版本
                            </Button>
                          ) : null}
                        </div>
                        {contentObj ? (
                          <details className="text-[11px] text-muted">
                            <summary className="cursor-pointer hover:text-foreground">
                              查看快照（{revRules.length} 条规则 · Include{' '}
                              {revIncludes.length} · Exclude{' '}
                              {revExcludes.length}）
                            </summary>
                            <div className="mt-1.5 space-y-1.5 rounded-md bg-secondary/30 p-2.5 text-foreground">
                              {revIncludes.length > 0 ? (
                                <div>
                                  <span className="font-semibold">
                                    Include：
                                  </span>
                                  <code className="font-mono">
                                    {revIncludes.join(', ')}
                                  </code>
                                </div>
                              ) : null}
                              {revExcludes.length > 0 ? (
                                <div>
                                  <span className="font-semibold">
                                    Exclude：
                                  </span>
                                  <code className="font-mono">
                                    {revExcludes.join(', ')}
                                  </code>
                                </div>
                              ) : null}
                              {revRules.map((item, rIdx) => (
                                <div
                                  className="rounded border border-border bg-surface px-2 py-1"
                                  key={`${revId}-${String(item.path ?? rIdx)}`}
                                >
                                  <div className="font-mono font-medium">
                                    {String(item.path ?? '**/*')}
                                  </div>
                                  <div className="whitespace-pre-wrap text-muted">
                                    {String(item.rule ?? '')}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </CardContent>
            ) : null}
          </Card>
        </div>
      )}

      {/* 切换范围未保存确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setPendingScope(null);
        }}
        open={pendingScope !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>放弃当前规则草稿并切换范围？</DialogTitle>
            <DialogDescription>
              当前编辑的评审规则尚未保存，切换范围将丢弃未保存改动。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setPendingScope(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              onClick={() => {
                if (pendingScope !== null) applyScope(pendingScope);
                setPendingScope(null);
              }}
              type="button"
              variant="destructive"
            >
              放弃并切换
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 清空规则确认弹窗 */}
      <Dialog onOpenChange={setDeleteConfirmOpen} open={deleteConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认清空当前范围规则？</DialogTitle>
            <DialogDescription>
              {repositoryId === null
                ? '清空全局页面规则后将回退至 OCR 内置默认规则，可随时在修订历史中恢复。'
                : '清空项目专属规则后将自动继承仓库 rule.json 或全局默认规则。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteMutation.isPending}
              onClick={() => void confirmDelete()}
              type="button"
              variant="destructive"
            >
              确认清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 恢复历史版本确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setRestoreConfirmId(null);
        }}
        open={restoreConfirmId !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>恢复到修订版本 #{restoreConfirmId}？</DialogTitle>
            <DialogDescription>
              恢复后将作为新的生效版本覆盖当前规则，并保留完整修订历史。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setRestoreConfirmId(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={restoreMutation.isPending}
              onClick={() => void confirmRestore()}
              type="button"
            >
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
