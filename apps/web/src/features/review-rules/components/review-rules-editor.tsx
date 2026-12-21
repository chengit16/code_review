'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Search,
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
import { parseProblemDetails } from '@/lib/api';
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

/** 评审规则编辑区、文件预览和版本历史。 */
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
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [draftBannerOpen, setDraftBannerOpen] = useState(false);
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

  const activeRecord = useMemo(() => {
    const data = overviewQuery.data;
    if (!data) return null;
    if (repositoryId === null) {
      return (data.global ?? data.global_rule ?? null) as Record<
        string,
        unknown
      > | null;
    }
    const repoList = Array.isArray(data.repositories)
      ? (data.repositories as Array<Record<string, unknown>>)
      : [];
    return (
      repoList.find(
        (item) => Number(item.repository_id ?? item.id) === repositoryId,
      ) ?? null
    );
  }, [overviewQuery.data, repositoryId]);

  const activeDoc = useMemo(() => {
    if (!activeRecord) return null;
    return (activeRecord.content ??
      activeRecord.rule_document ??
      activeRecord.document ??
      activeRecord) as Record<string, unknown> | null;
  }, [activeRecord]);

  const updatedAt =
    typeof activeRecord?.updated_at === 'string'
      ? activeRecord.updated_at
      : typeof activeDoc?.updated_at === 'string'
        ? activeDoc.updated_at
        : null;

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
    setDraftBannerOpen(true);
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
        path: '',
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
    const includes = parseLines(includeText);
    const excludes = parseLines(excludeText);
    const trimmed = rules.map((r) => ({
      path: r.path.trim(),
      rule: r.rule.trim(),
      merge_system_rule: r.merge_system_rule !== false,
    }));
    if (trimmed.some((r) => !r.path || !r.rule)) {
      setErrorMsg('每条规则都需要填写路径模式和审核内容');
      return;
    }
    if (
      trimmed.length === 0 &&
      includes.length === 0 &&
      excludes.length === 0
    ) {
      setErrorMsg('请至少配置一条规则或过滤路径');
      return;
    }
    try {
      await saveMutation.mutateAsync({
        repositoryId,
        body: {
          include: includes,
          exclude: excludes,
          rules: trimmed,
        },
      });
      setDirty(false);
      setNotice(
        repositoryId === null ? '全局评审规则已保存' : '项目专属评审规则已保存',
      );
    } catch (err) {
      setErrorMsg(parseProblemDetails(err).message);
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
      setErrorMsg(parseProblemDetails(err).message);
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
      setErrorMsg(parseProblemDetails(err).message);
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
      setErrorMsg(parseProblemDetails(err).message);
    }
  }

  const revisions = revisionsQuery.data ?? [];
  const hasConfig = activeDoc !== null && Object.keys(activeDoc).length > 0;
  const formattedUpdatedAt = updatedAt
    ? (() => {
        const d = new Date(updatedAt);
        return Number.isNaN(d.getTime())
          ? updatedAt
          : d.toLocaleString('zh-CN');
      })()
    : null;
  const previews = previewsQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-card-border bg-surface px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium" htmlFor="rule-scope-select">
            配置范围
          </label>
          <select
            className="h-9 min-w-52 rounded-md border border-input bg-surface px-3 text-[13px]"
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
            <option value="global">全局规则</option>
            {repositories.map((repo) => (
              <option key={repo.id} value={String(repo.id)}>
                {repo.name}
              </option>
            ))}
          </select>
        </div>
        <Badge variant={hasConfig ? 'default' : 'secondary'}>
          {hasConfig ? '已配置' : '使用下一级规则'}
        </Badge>
        {hasConfig && formattedUpdatedAt ? (
          <span className="text-muted tabular-nums">
            更新于 {formattedUpdatedAt}
          </span>
        ) : null}
        {dirty ? <Badge variant="warning">未保存</Badge> : null}
      </div>

      {draftBannerOpen ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-accent-border bg-accent-soft px-4 py-3 text-xs text-accent-text">
          <div className="space-y-0.5">
            <div className="font-semibold">已从误报发现带入规则草稿</div>
            <p>
              已追加至规则列表末尾，可将文件路径调整为通配模式（如
              src/module/*.ts）并完善约束后点击「保存规则」。
            </p>
          </div>
          <button
            aria-label="关闭草稿提示"
            className="shrink-0 text-accent-text/70 hover:text-accent-text"
            onClick={() => setDraftBannerOpen(false)}
            type="button"
          >
            ✕
          </button>
        </div>
      ) : null}

      {overviewQuery.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <div className="space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
            <form
              className="min-w-0 space-y-4"
              id="review-rules-editor"
              onSubmit={handleSave}
            >
              <section>
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                  <CardTitle className="text-sm">
                    规则条目{' '}
                    <span className="ml-2 font-normal">{rules.length}</span>
                  </CardTitle>
                  {session.canEdit ? (
                    <Button
                      onClick={addRuleRow}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Plus className="mr-1 size-3.5" />
                      添加规则
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {rules.length === 0 ? (
                    <p className="py-6 text-center text-muted">
                      当前范围暂无自定义规则，点击「添加规则」添加。
                    </p>
                  ) : (
                    rules.map((entry, idx) => (
                      <div
                        className="space-y-3 rounded-lg border border-border bg-surface p-4"
                        key={entry.uid}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="mr-auto">规则 {idx + 1}</strong>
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
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor={`rule-path-${entry.uid}`}>
                            文件路径模式
                          </label>
                          <Input
                            id={`rule-path-${entry.uid}`}
                            className="h-10 flex-1 rounded-md border-input bg-surface font-mono text-xs"
                            disabled={!session.canEdit}
                            onChange={(e) =>
                              updateRuleRow(entry.uid, { path: e.target.value })
                            }
                            placeholder="例如 src/**/*.go"
                            value={entry.path}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor={`rule-content-${entry.uid}`}>
                            评审内容
                          </label>
                          <textarea
                            id={`rule-content-${entry.uid}`}
                            className="min-h-40 w-full rounded-md border border-input bg-surface px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent"
                            disabled={!session.canEdit}
                            onChange={(e) =>
                              updateRuleRow(entry.uid, { rule: e.target.value })
                            }
                            placeholder="说明要检查的内容、判断依据和输出要求。"
                            value={entry.rule}
                          />
                        </div>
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
                          同时保留 OCR 内置语言规则
                        </label>
                      </div>
                    ))
                  )}
                </CardContent>
              </section>
              <Card className="rounded-lg p-4">
                <CardHeader className="pb-4">
                  <CardTitle>路径过滤</CardTitle>
                  <p className="text-xs text-muted">每行一个路径模式</p>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label
                      className="text-xs font-medium"
                      htmlFor="rule-include"
                    >
                      额外纳入的路径
                    </label>
                    <textarea
                      className="min-h-24 w-full rounded-md border border-input bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                      disabled={!session.canEdit}
                      id="rule-include"
                      onChange={(e) => {
                        setIncludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="**/*.test.ts"
                      value={includeText}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      className="text-xs font-medium"
                      htmlFor="rule-exclude"
                    >
                      排除的路径
                    </label>
                    <textarea
                      className="min-h-28 w-full rounded-md border border-input bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                      disabled={!session.canEdit}
                      id="rule-exclude"
                      onChange={(e) => {
                        setExcludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder={
                        '**/.*/**/*\n**/node_modules/**\n**/dist/**\n**/generated/**'
                      }
                      value={excludeText}
                    />
                  </div>
                </CardContent>
              </Card>
            </form>
            <aside className="min-w-0 space-y-4">
              <Card
                aria-labelledby="rule-preview-heading"
                className="space-y-3 rounded-xl border-card-border p-4"
              >
                <h2
                  className="flex items-center gap-2 text-sm font-semibold"
                  id="rule-preview-heading"
                >
                  <Search className="size-4" /> 规则生效预览
                </h2>
                {dirty ? (
                  <p className="text-xs text-warning">
                    当前有未保存修改，预览基于已保存的规则版本执行。
                  </p>
                ) : null}
                <CardContent className="space-y-3 text-xs">
                  <form className="grid gap-3" onSubmit={handlePreview}>
                    {repositoryId === null ? (
                      <label className="grid gap-1.5 text-sm font-medium">
                        目标项目
                        <select
                          className="h-10 w-full rounded-md border border-input bg-surface px-2.5 font-normal"
                          onChange={(e) => setPreviewRepoId(e.target.value)}
                          value={String(effectivePreviewRepoId ?? '')}
                        >
                          {repositories.length === 0 ? (
                            <option value="">暂无已接入项目</option>
                          ) : null}
                          {repositories.map((repo) => (
                            <option key={repo.id} value={String(repo.id)}>
                              {repo.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <label
                      className="grid gap-1.5 text-sm font-medium"
                      htmlFor="rule-preview-path"
                    >
                      仓库内文件路径
                      <Input
                        className="h-11 rounded-md border-input bg-surface font-normal"
                        id="rule-preview-path"
                        onChange={(e) => setPreviewPath(e.target.value)}
                        placeholder="src/main.py"
                        value={previewPath}
                      />
                    </label>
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
                      <Search className="size-4" />
                      检查命中规则
                    </Button>
                  </form>

                  {previews.length > 0 ? (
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
                  ) : null}
                </CardContent>
              </Card>
              <Card className="rounded-xl border-card-border p-4 text-xs">
                <CardTitle className="pb-2 text-sm">规则优先级</CardTitle>
                <ol className="list-decimal space-y-1.5 pl-5 text-muted">
                  <li>项目页面规则</li>
                  <li>仓库 rule.json</li>
                  <li>全局页面规则</li>
                  <li>OCR 内置规则</li>
                </ol>
              </Card>
              <Card className="rounded-xl border-card-border p-4">
                <button
                  aria-expanded={historyOpen}
                  className="flex w-full items-center gap-2 text-left text-sm"
                  onClick={() => setHistoryOpen((value) => !value)}
                  type="button"
                >
                  {historyOpen ? (
                    <ChevronUp className="size-4" />
                  ) : (
                    <ChevronDown className="size-4 -rotate-90" />
                  )}
                  {revisions.length > 0
                    ? `版本历史（最近 ${revisions.length} 条）`
                    : '版本历史 · 最近 50 次变更'}
                </button>
                {historyOpen ? (
                  <CardContent className="mt-3 space-y-2 text-xs">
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
            </aside>
          </div>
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
          {session.canEdit ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-card-border bg-surface px-4 py-2.5 shadow-sm">
              <span className="text-xs text-muted" role="status">
                {saveMutation.isPending
                  ? '正在保存规则…'
                  : dirty
                    ? `${rules.length} 条规则 · 有未保存的更改`
                    : `${rules.length} 条规则 · 当前配置已保存`}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  disabled={deleteMutation.isPending || !hasConfig}
                  onClick={() => setDeleteConfirmOpen(true)}
                  size="sm"
                  type="button"
                  variant="ghost"
                  className="text-danger"
                >
                  <Trash2 className="size-4" />
                  删除配置
                </Button>
                <Button
                  disabled={saveMutation.isPending || !dirty}
                  form="review-rules-editor"
                  size="sm"
                  type="submit"
                >
                  <Save className="mr-1.5 size-3.5" />
                  {saveMutation.isPending ? '保存中…' : '保存规则'}
                </Button>
              </div>
            </div>
          ) : null}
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
