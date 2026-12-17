'use client';

import { useQuery } from '@tanstack/react-query';
import { History, Play, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { useUnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

/** 独立评审规则编辑器：支持全局/项目范围切换、结构化路径规则、发现沉淀预填、异步预览与历史版本恢复。 */
export function ReviewRulesEditor() {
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
  const [previewPath, setPreviewPath] = useState('');
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const draftAppliedRef = useRef(false);

  useUnsavedChangesGuard(dirty);

  const repositoryId = scope === 'global' ? null : Number(scope);

  const overviewQuery = useQuery(reviewRulesOverviewQuery());
  const repositoriesQuery = useQuery(reviewRulesRepositoriesQuery());
  const revisionsQuery = useQuery(reviewRuleRevisionsQuery(repositoryId));
  const previewsQuery = useQuery({
    ...reviewRulePreviewsQuery(repositoryId ?? 0),
    enabled: repositoryId !== null && repositoryId > 0,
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
    const mapped: EditableRuleEntry[] = rawRules.map((entry, idx) => ({
      uid: `rule-${idx}-${entry.path}`,
      path: entry.path ?? '',
      rule: entry.rule ?? '',
      merge_system_rule: entry.merge_system_rule !== false,
    }));

    if (!draftAppliedRef.current && (draftPathParam || draftRuleParam)) {
      mapped.push({
        uid: `draft-${Date.now()}`,
        path: draftPathParam ?? '**/*',
        rule: draftRuleParam ?? '',
        merge_system_rule: true,
      });
      draftAppliedRef.current = true;
      setDirty(true);
      setNotice('已从评审发现自动预填一条规则草稿，请核对后保存');
    } else {
      setDirty(false);
    }

    setRules(mapped);
    setIncludeText(
      Array.isArray(doc.include) ? (doc.include as string[]).join('\n') : '',
    );
    setExcludeText(
      Array.isArray(doc.exclude) ? (doc.exclude as string[]).join('\n') : '',
    );
  }, [activeDoc, draftPathParam, draftRuleParam, overviewQuery.isSuccess]);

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

  async function handleDelete() {
    if (
      !window.confirm(
        repositoryId === null
          ? '确认清空全局自定义规则并回退至内置规则？'
          : '确认删除该项目的覆盖规则并继承全局规则？',
      )
    ) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteMutation.mutateAsync(repositoryId);
      setDirty(false);
      setNotice('规则已重置');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除规则失败');
    }
  }

  async function handleRestore(revisionId: number) {
    if (!window.confirm(`确认恢复到修订版本 #${revisionId}？`)) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await restoreMutation.mutateAsync({ repositoryId, revisionId });
      setDirty(false);
      setNotice(`已恢复到版本 #${revisionId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复版本失败');
    }
  }

  async function handlePreview(event: React.FormEvent) {
    event.preventDefault();
    if (!repositoryId || !previewPath.trim()) return;
    setErrorMsg(null);
    try {
      await previewMutation.mutateAsync({
        repositoryId,
        filePath: previewPath.trim(),
      });
      setNotice(`已触发 ${previewPath.trim()} 的规则匹配预览`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '触发规则预览失败');
    }
  }

  const repositories = repositoriesQuery.data ?? [];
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
            单条规则支持按路径 glob
            顺序匹配，勾选「合并内置规则」可在自定义规则基础上保留默认安全与缺陷检查。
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
              if (
                dirty &&
                !window.confirm('当前规则有未保存改动，确定切换范围？')
              ) {
                return;
              }
              setScope(e.target.value);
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
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <form className="space-y-4 lg:col-span-2" onSubmit={handleSave}>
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
                  <p className="py-4 text-center text-muted">
                    当前范围暂无自定义规则，点击「新增规则」添加。
                  </p>
                ) : (
                  rules.map((entry) => (
                    <div
                      className="space-y-2 rounded-lg border border-border bg-secondary/15 p-3"
                      key={entry.uid}
                    >
                      <div className="flex flex-wrap items-center gap-2">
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
                          <Button
                            aria-label="删除此条规则"
                            onClick={() => removeRuleRow(entry.uid)}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            <Trash2 className="size-3.5 text-danger" />
                          </Button>
                        ) : null}
                      </div>
                      <textarea
                        aria-label="规则内容"
                        className="min-h-20 w-full rounded-lg border border-input bg-surface px-3 py-2 text-xs text-foreground outline-none focus:border-accent"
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

                <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      className="font-medium text-foreground"
                      htmlFor="rule-include"
                    >
                      Include 白名单（每行一条 Glob）
                    </label>
                    <textarea
                      className="min-h-20 w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-xs"
                      disabled={!session.canEdit}
                      id="rule-include"
                      onChange={(e) => {
                        setIncludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="src/**/*"
                      value={includeText}
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      className="font-medium text-foreground"
                      htmlFor="rule-exclude"
                    >
                      Exclude 忽略清单（每行一条 Glob）
                    </label>
                    <textarea
                      className="min-h-20 w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-xs"
                      disabled={!session.canEdit}
                      id="rule-exclude"
                      onChange={(e) => {
                        setExcludeText(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="**/*.generated.ts"
                      value={excludeText}
                    />
                  </div>
                </div>

                {session.canEdit ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <Button
                      disabled={saveMutation.isPending}
                      size="sm"
                      type="submit"
                    >
                      <Save className="mr-1.5 size-3.5" />
                      {saveMutation.isPending ? '保存中…' : '保存规则'}
                    </Button>
                    <Button
                      disabled={deleteMutation.isPending}
                      onClick={() => void handleDelete()}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      清空并回退上级规则
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </form>

          {/* 右侧：规则预览 + 修订历史 */}
          <div className="space-y-4">
            {repositoryId !== null ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">规则生效预览</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <form className="flex gap-2" onSubmit={handlePreview}>
                    <Input
                      aria-label="预览文件路径"
                      className="h-8 text-xs"
                      onChange={(e) => setPreviewPath(e.target.value)}
                      placeholder="输入路径如 src/app.ts"
                      value={previewPath}
                    />
                    <Button
                      disabled={
                        previewMutation.isPending || !previewPath.trim()
                      }
                      size="sm"
                      type="submit"
                      variant="secondary"
                    >
                      <Play className="mr-1 size-3" />
                      预览
                    </Button>
                  </form>
                  {previews.slice(0, 5).map((pv) => (
                    <div
                      className="space-y-1 rounded-lg border border-border px-2.5 py-2"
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
                        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-secondary/40 p-2 font-mono text-[11px]">
                          {String(pv.output)}
                        </pre>
                      ) : pv.summary ? (
                        <p className="text-muted">{String(pv.summary)}</p>
                      ) : null}
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader className="flex flex-row items-center gap-2 pb-2">
                <History className="size-4 text-muted" />
                <CardTitle className="text-sm">
                  修订历史（{revisions.length}）
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {revisions.length === 0 ? (
                  <p className="text-muted">暂无历史修订版本。</p>
                ) : (
                  revisions.slice(0, 50).map((rev) => {
                    const revId = Number(rev.id ?? rev.revision_id ?? 0);
                    const actionRaw = String(rev.action ?? 'saved');
                    const actionText =
                      actionRaw === 'deleted'
                        ? '已删除'
                        : actionRaw === 'restored'
                          ? `已恢复自 #${String(rev.restored_from ?? '')}`
                          : '已保存';
                    return (
                      <div
                        className="space-y-1.5 rounded-lg border border-border px-2.5 py-2"
                        key={revId}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5 font-medium text-foreground">
                              <span>版本 #{revId}</span>
                              <Badge variant="outline">{actionText}</Badge>
                            </div>
                            <div className="text-[11px] text-muted">
                              {String(rev.created_at ?? '')}
                            </div>
                          </div>
                          {session.canEdit && revId > 0 ? (
                            <Button
                              disabled={restoreMutation.isPending}
                              onClick={() => void handleRestore(revId)}
                              size="sm"
                              variant="outline"
                            >
                              <RotateCcw className="mr-1 size-3" />
                              恢复
                            </Button>
                          ) : null}
                        </div>
                        {rev.content ? (
                          <details className="text-[11px] text-muted">
                            <summary className="cursor-pointer hover:text-foreground">
                              查看版本内容
                            </summary>
                            <pre className="mt-1 max-h-40 overflow-auto rounded bg-secondary/40 p-2 font-mono text-[10px]">
                              {JSON.stringify(rev.content, null, 2)}
                            </pre>
                          </details>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
