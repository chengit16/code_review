'use client';

import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Pencil, Plus, Search } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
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
  useActivateModelProfileMutation,
  useCreateModelProfileMutation,
  useDeleteModelProfileMutation,
  useFetchModelCatalogMutation,
  useTestModelConnectionMutation,
  useUpdateModelProfileMutation,
} from '../api/mutations';
import {
  modelProfilesQuery,
  modelProfileUsageQuery,
  settingsConnectionChecksQuery,
} from '../api/queries';

const PROVIDER_OPTIONS = [
  { value: 'dashscope', label: '百炼 / DashScope' },
  { value: 'openai', label: 'OpenAI (openai)' },
  { value: 'anthropic', label: 'Anthropic (anthropic)' },
  { value: 'openai_compatible', label: 'OpenAI 兼容网关 (openai_compatible)' },
] as const;

const REASONING_EFFORT_OPTIONS = [
  { value: '', label: '默认（跟随模型）' },
  { value: 'low', label: 'Low（轻量推理）' },
  { value: 'medium', label: 'Medium（均衡）' },
  { value: 'high', label: 'High（深度推理）' },
  { value: 'max', label: 'Max（最大推理）' },
] as const;

function isActiveProfile(item: Record<string, unknown>): boolean {
  return Boolean(item.enabled ?? item.is_active ?? item.active);
}

export function ModelProfilesPanel({
  actionHost,
  canEdit,
}: {
  actionHost?: HTMLDivElement | null;
  canEdit: boolean;
}) {
  const modelsQuery = useQuery(modelProfilesQuery());
  const usageQuery = useQuery(modelProfileUsageQuery());
  const checksQuery = useQuery(settingsConnectionChecksQuery());

  const createProfile = useCreateModelProfileMutation();
  const updateProfile = useUpdateModelProfileMutation();
  const deleteProfile = useDeleteModelProfileMutation();
  const activateProfile = useActivateModelProfileMutation();
  const fetchCatalog = useFetchModelCatalogMutation();
  const testConnection = useTestModelConnectionMutation();

  const [keyword, setKeyword] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'default' | 'standby'
  >('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [isEndpointOpen, setIsEndpointOpen] = useState(false);
  const [testConfirmId, setTestConfirmId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('dashscope');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [currency, setCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [inputPrice, setInputPrice] = useState('');
  const [outputPrice, setOutputPrice] = useState('');
  const [catalogModels, setCatalogModels] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allProfiles = modelsQuery.data ?? [];
  const editingProfile = allProfiles.find(
    (item) => Number(item.id) === editingId,
  );
  const defaultCount = allProfiles.filter(isActiveProfile).length;
  const standbyCount = allProfiles.length - defaultCount;

  const latestCheckByProfile = useMemo(() => {
    const map = new Map<number, Record<string, unknown>>();
    for (const chk of checksQuery.data ?? []) {
      if (String(chk.kind ?? '') !== 'model') continue;
      const pid = Number(chk.model_profile_id ?? 0);
      if (pid > 0 && !map.has(pid)) map.set(pid, chk);
    }
    return map;
  }, [checksQuery.data]);

  const profiles = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return [...allProfiles]
      .filter((item) => {
        const active = isActiveProfile(item);
        if (statusFilter === 'default' && !active) return false;
        if (statusFilter === 'standby' && active) return false;
        if (!kw) return true;
        return [item.name, item.model, item.provider, item.base_url]
          .map((v) => String(v ?? ''))
          .join(' ')
          .toLowerCase()
          .includes(kw);
      })
      .sort((a, b) => Number(isActiveProfile(b)) - Number(isActiveProfile(a)));
  }, [allProfiles, keyword, statusFilter]);

  const usageMap = usageQuery.data ?? {};
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(profiles.length / pageSize)),
  );
  const rows = profiles.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  function openCreate() {
    setEditingId(null);
    setName('');
    setProvider('dashscope');
    setBaseUrl('');
    setIsEndpointOpen(false);
    setApiKey('');
    setModelName('');
    setReasoningEffort('');
    setCurrency('CNY');
    setInputPrice('');
    setOutputPrice('');
    setCatalogModels([]);
    setErrorMsg(null);
    setModalOpen(true);
  }

  function openEdit(item: Record<string, unknown>) {
    setEditingId(Number(item.id));
    setName(String(item.name ?? ''));
    setProvider(String(item.provider ?? 'openai_compatible'));
    setBaseUrl(String(item.base_url ?? ''));
    setIsEndpointOpen(Boolean(item.base_url));
    setApiKey('');
    setModelName(String(item.model ?? ''));
    setReasoningEffort(String(item.reasoning_effort ?? ''));
    setCurrency(item.price_currency === 'USD' ? 'USD' : 'CNY');
    setInputPrice(
      item.input_price_per_million != null
        ? String(item.input_price_per_million)
        : '',
    );
    setOutputPrice(
      item.output_price_per_million != null
        ? String(item.output_price_per_million)
        : '',
    );
    setCatalogModels([]);
    setErrorMsg(null);
    setModalOpen(true);
  }

  async function handleFetchCatalog() {
    setErrorMsg(null);
    try {
      const res = await fetchCatalog.mutateAsync({
        provider,
        base_url: baseUrl.trim() || undefined,
        api_key: apiKey.trim() || undefined,
        profile_id: editingId,
      });
      const list = Array.isArray(res.models)
        ? (res.models as unknown[]).map((m) =>
            typeof m === 'string'
              ? m
              : String((m as Record<string, unknown>).id ?? ''),
          )
        : [];
      setCatalogModels(list.filter(Boolean));
      if (list.length > 0 && !modelName) {
        setModelName(list[0] ?? '');
      }
      setNotice(`成功拉取 ${list.length} 个可用模型`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '拉取模型目录失败');
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    try {
      if (editingId === null) {
        await createProfile.mutateAsync({
          name: name.trim(),
          provider,
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          model: modelName.trim(),
          reasoning_effort: reasoningEffort || null,
          price_currency: currency,
          input_price_per_million: inputPrice ? Number(inputPrice) : null,
          output_price_per_million: outputPrice ? Number(outputPrice) : null,
        });
        setNotice('已新增模型配置');
      } else {
        await updateProfile.mutateAsync({
          profileId: editingId,
          body: {
            name: name.trim(),
            provider,
            base_url: baseUrl.trim(),
            ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
            model: modelName.trim(),
            reasoning_effort: reasoningEffort || null,
            price_currency: currency,
            input_price_per_million: inputPrice ? Number(inputPrice) : null,
            output_price_per_million: outputPrice ? Number(outputPrice) : null,
          },
        });
        setNotice('模型配置已更新');
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存模型配置失败');
    }
  }

  async function confirmTest() {
    if (!testConfirmId) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await testConnection.mutateAsync(testConfirmId);
      setNotice(`已触发模型 #${testConfirmId} 的连通性检测`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起连通性检测失败');
    } finally {
      setTestConfirmId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteProfile.mutateAsync(deleteTarget.id);
      setNotice(`已删除模型配置「${deleteTarget.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除模型配置失败');
    } finally {
      setDeleteTarget(null);
    }
  }

  const createAction = canEdit ? (
    <Button className="h-10 px-4" onClick={openCreate} size="sm">
      <Plus className="size-4" />
      新增模型
    </Button>
  ) : null;

  return (
    <Card className="border-0 bg-transparent p-0">
      {actionHost ? createPortal(createAction, actionHost) : null}
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                ['all', '全部', allProfiles.length],
                ['default', '全局默认', defaultCount],
                ['standby', '非默认', standbyCount],
              ] as const
            ).map(([val, label, count]) => (
              <Button
                key={val}
                aria-pressed={statusFilter === val}
                onClick={() => {
                  setStatusFilter(val);
                  setPage(1);
                }}
                size="sm"
                type="button"
                variant={statusFilter === val ? 'default' : 'outline'}
              >
                {label}
                <span className="ml-1 rounded bg-black/10 px-1 text-[10px]">
                  {count}
                </span>
              </Button>
            ))}
          </div>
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
              aria-label="搜索模型配置"
              className="h-10 min-w-0 flex-1 rounded-md border-input bg-surface text-sm sm:w-56"
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="搜索模型名称、标识或端点"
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

        {modelsQuery.isError ? (
          <p role="alert" className="text-sm text-danger">
            {parseProblemDetails(modelsQuery.error).message}
          </p>
        ) : null}
        <section
          className="space-y-3 md:hidden"
          aria-label="评审模型卡片"
          aria-busy={modelsQuery.isFetching}
        >
          {rows.map((item) => {
            const id = Number(item.id);
            const name = String(item.name ?? `模型 #${id}`);
            const isActive = isActiveProfile(item);
            const input = item.input_price_per_million;
            const output = item.output_price_per_million;
            const status = String(latestCheckByProfile.get(id)?.status ?? '');
            const isPassed = ['passed', 'ok', 'succeeded'].includes(status);
            return (
              <article
                className={`space-y-3 rounded-lg border p-3.5 ${isActive ? 'border-accent/55 bg-accent/5' : 'border-border bg-surface'}`}
                key={id}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words font-semibold">{name}</h2>
                    <code className="break-all text-xs text-muted">
                      {String(item.model || '未填写模型标识')}
                    </code>
                  </div>
                  <Badge variant={isActive ? 'default' : 'secondary'}>
                    {isActive ? '全局默认' : '非默认'}
                  </Badge>
                </div>
                <dl className="grid grid-cols-2 gap-x-2 gap-y-2 rounded-lg bg-secondary/65 p-3 text-xs">
                  <div>
                    <dt className="text-muted">Provider</dt>
                    <dd className="mt-1 break-words">
                      {String(item.provider ?? '—')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">输入 / 输出单价</dt>
                    <dd className="mt-1 font-medium">
                      {input == null && output == null
                        ? '未配置单价'
                        : `${String(item.price_currency ?? 'CNY')} ${String(input ?? '—')} / ${String(output ?? '—')}`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">项目指定</dt>
                    <dd className="mt-1">
                      {usageQuery.isSuccess
                        ? `${String(usageMap[String(id)] ?? 0)} 个项目`
                        : '待确认'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span className="min-w-0 break-all">
                    {String(item.base_url || 'Provider 内置端点')}
                  </span>
                  <span>
                    {isPassed
                      ? '连通通过'
                      : status === 'failed'
                        ? '连通失败'
                        : status || '尚未测试'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Button
                    className="h-10"
                    disabled={
                      testConnection.isPending ||
                      !item.model ||
                      item.has_api_key === false
                    }
                    onClick={() => setTestConfirmId(id)}
                    variant="outline"
                  >
                    <FlaskConical className="size-4" /> 测试连接
                  </Button>
                  {canEdit ? (
                    <div className="flex items-center gap-2">
                      <button
                        className="text-sm text-accent hover:underline"
                        onClick={() => openEdit(item)}
                        type="button"
                      >
                        编辑
                      </button>
                      {!isActive ? (
                        <button
                          className="text-sm text-accent hover:underline"
                          disabled={activateProfile.isPending}
                          onClick={() => activateProfile.mutate(id)}
                          type="button"
                        >
                          设为默认
                        </button>
                      ) : null}
                      <button
                        className="text-sm text-danger hover:underline disabled:text-muted/60"
                        disabled={isActive || deleteProfile.isPending}
                        onClick={() => setDeleteTarget({ id, name })}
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
              {modelsQuery.isPending
                ? '正在读取模型配置…'
                : '暂无符合条件的评审模型配置'}
            </p>
          ) : null}
        </section>
        <div className="hidden md:block">
          <Table
            aria-busy={modelsQuery.isFetching}
            className="bg-surface min-w-190"
          >
            <TableHeader className="bg-secondary/35">
              <TableRow>
                <TableHead>模型 / 标识</TableHead>
                <TableHead>使用范围</TableHead>
                <TableHead>输入 / 输出单价</TableHead>
                <TableHead>项目指定</TableHead>
                <TableHead>连接测试</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => {
                const id = Number(item.id);
                const isActive = isActiveProfile(item);
                const isExpanded = id === expandedId;
                const name = String(item.name ?? `模型 #${id}`);
                const input = item.input_price_per_million;
                const output = item.output_price_per_million;
                const checkStatus = String(
                  latestCheckByProfile.get(id)?.status ?? '',
                );
                const checkPassed = ['passed', 'ok', 'succeeded'].includes(
                  checkStatus,
                );

                return (
                  <Fragment key={id}>
                    <TableRow>
                      <TableCell>
                        <div className="flex items-start gap-2">
                          <Button
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded ? '收起模型详情' : '展开模型详情'
                            }
                            className="h-6 px-1.5"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : id)
                            }
                            size="sm"
                            variant="outline"
                          >
                            <span aria-hidden="true">
                              {isExpanded ? '−' : '+'}
                            </span>
                          </Button>
                          <div>
                            <div className="font-semibold">{name}</div>
                            <div className="font-mono text-xs text-muted">
                              {String(item.model || '未填写模型标识')}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isActive ? 'success' : 'secondary'}>
                          {isActive ? '全局默认' : '非默认'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        {input == null && output == null
                          ? '未配置单价'
                          : `${String(item.price_currency ?? 'CNY')} ${String(input ?? '—')} / ${String(output ?? '—')}`}
                      </TableCell>
                      <TableCell className="text-xs">
                        {usageQuery.isSuccess
                          ? `${String(usageMap[String(id)] ?? 0)} 个项目`
                          : '待确认'}
                      </TableCell>
                      <TableCell className="text-xs">
                        {checkStatus ? (
                          <Badge
                            variant={
                              checkPassed
                                ? 'success'
                                : checkStatus === 'failed'
                                  ? 'destructive'
                                  : 'outline'
                            }
                          >
                            {checkPassed
                              ? '连通通过'
                              : checkStatus === 'failed'
                                ? '连通失败'
                                : checkStatus}
                          </Badge>
                        ) : (
                          <span className="text-muted">尚未测试</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          {canEdit ? (
                            <Button
                              aria-label={`编辑模型 ${name}`}
                              onClick={() => openEdit(item)}
                              size="sm"
                              variant="ghost"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                          ) : null}
                          <Button
                            disabled={
                              testConnection.isPending ||
                              !item.model ||
                              item.has_api_key === false
                            }
                            onClick={() => setTestConfirmId(id)}
                            size="sm"
                            variant="outline"
                          >
                            <FlaskConical className="size-3.5" />
                            测试连接
                          </Button>
                          {canEdit && !isActive ? (
                            <details className="relative">
                              <summary
                                aria-label={`${name} 更多操作`}
                                className="cursor-pointer list-none rounded px-2 py-1 hover:bg-secondary"
                              >
                                ⋯
                              </summary>
                              <div className="flex flex-wrap gap-1">
                                <Button
                                  disabled={activateProfile.isPending}
                                  onClick={() => activateProfile.mutate(id)}
                                  size="sm"
                                  variant="ghost"
                                >
                                  设为默认
                                </Button>
                                <Button
                                  disabled={deleteProfile.isPending}
                                  onClick={() => setDeleteTarget({ id, name })}
                                  size="sm"
                                  variant="ghost"
                                >
                                  删除
                                </Button>
                              </div>
                            </details>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                    {isExpanded ? (
                      <TableRow className="bg-secondary/20">
                        <TableCell colSpan={6}>
                          <dl className="flex flex-wrap gap-x-6 gap-y-2 pl-8 text-xs">
                            <div>
                              <dt className="text-muted">Provider</dt>
                              <dd>{String(item.provider ?? '—')}</dd>
                            </div>
                            <div>
                              <dt className="text-muted">服务端点</dt>
                              <dd>
                                {String(item.base_url || 'Provider 内置端点')}
                              </dd>
                            </div>
                            {item.reasoning_effort ? (
                              <div>
                                <dt className="text-muted">推理强度</dt>
                                <dd>{String(item.reasoning_effort)}</dd>
                              </div>
                            ) : null}
                          </dl>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
              {!rows.length ? (
                <TableRow>
                  <TableCell
                    className="py-8 text-center text-xs text-muted"
                    colSpan={6}
                  >
                    {modelsQuery.isPending
                      ? '正在读取模型配置…'
                      : '暂无符合条件的评审模型配置'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
        <ListPagination
          compact
          disabled={!modelsQuery.isSuccess}
          label="模型配置分页"
          onPage={setPage}
          onPageSize={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          page={currentPage}
          pageSize={pageSize}
          total={modelsQuery.isSuccess ? profiles.length : undefined}
        />
      </CardContent>

      {/* 新增/编辑模型弹窗 */}
      <Dialog onOpenChange={setModalOpen} open={modalOpen}>
        <DialogContent className="min-h-[min(706px,calc(100dvh-20px))] max-h-[calc(100dvh-20px)] max-w-[650px] gap-0 rounded-lg p-0">
          <DialogHeader className="border-b border-border px-6 py-6 pr-14">
            <DialogTitle>
              {editingId === null
                ? '新增模型'
                : `编辑 ${editingProfile?.name ?? `#${editingId}`}`}
            </DialogTitle>
            <DialogDescription className="sr-only">
              配置评审使用的模型。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4 px-6 pt-3 pb-8 text-sm"
            onSubmit={handleSave}
          >
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="font-semibold" htmlFor="mp-name">
                  配置名称
                </label>
                <Input
                  className="h-10 rounded-md border-input bg-surface"
                  id="mp-name"
                  placeholder="例如：百炼主力模型"
                  onChange={(e) => setName(e.target.value)}
                  required
                  value={name}
                />
              </div>
              <div className="space-y-1.5">
                <label className="font-semibold" htmlFor="mp-provider">
                  Provider
                </label>
                <select
                  className="h-11 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                  id="mp-provider"
                  onChange={(e) => setProvider(e.target.value)}
                  value={provider}
                >
                  {PROVIDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  {!PROVIDER_OPTIONS.some((o) => o.value === provider) &&
                  provider ? (
                    <option value={provider}>{provider}</option>
                  ) : null}
                </select>
              </div>
            </div>
            <details
              className="rounded-lg border border-input bg-secondary/60 px-4 py-3"
              onToggle={(event) => setIsEndpointOpen(event.currentTarget.open)}
              open={isEndpointOpen}
            >
              <summary className="cursor-pointer font-medium">
                可选：<span>自定义服务端点</span>
              </summary>
              <div className="mt-3">
                <div className="space-y-1.5">
                  <label className="font-semibold" htmlFor="mp-url">
                    Base URL
                  </label>
                  <Input
                    id="mp-url"
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    value={baseUrl}
                  />
                </div>
              </div>
            </details>
            <div className="space-y-1.5">
              <label className="font-semibold" htmlFor="mp-key">
                API Key{editingId !== null ? '（留空沿用已保存密钥）' : ''}
              </label>
              <SecretInput
                className="h-10 rounded-md border-input bg-surface"
                id="mp-key"
                secretLabel=" API Key"
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="填写 API Key（可先留空存草稿）"
                value={apiKey}
              />
            </div>
            <div className="space-y-1.5">
              <label className="font-semibold" htmlFor="mp-model">
                模型标识
              </label>
              <div className="flex">
                <Input
                  className="h-10 min-w-0 rounded-l-md rounded-r-none border-input bg-surface"
                  id="mp-model"
                  onChange={(event) => setModelName(event.target.value)}
                  placeholder="填写模型标识，或点击右侧自动获取"
                  value={modelName}
                />
                <Button
                  className="h-10 shrink-0 rounded-l-none rounded-r-md border-l-0"
                  disabled={
                    fetchCatalog.isPending ||
                    (!apiKey.trim() && editingProfile?.has_api_key !== true)
                  }
                  onClick={() => void handleFetchCatalog()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Search className="size-4" />
                  {fetchCatalog.isPending ? '获取中…' : '自动获取模型'}
                </Button>
              </div>
              {catalogModels.length > 0 ? (
                <select
                  aria-label="选择拉取的模型"
                  className="mt-1 h-8 w-full rounded-md border border-input bg-surface px-2 text-xs"
                  onChange={(e) => setModelName(e.target.value)}
                  value={modelName}
                >
                  {catalogModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <label className="font-semibold" htmlFor="mp-reasoning">
                推理强度
              </label>
              <select
                className="h-11 w-full rounded-md border border-input bg-surface px-2.5 text-sm"
                id="mp-reasoning"
                onChange={(e) => setReasoningEffort(e.target.value)}
                value={reasoningEffort}
              >
                {REASONING_EFFORT_OPTIONS.map((opt) => (
                  <option key={opt.value || 'default'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <details className="rounded-lg border border-input bg-secondary/60 px-4 py-3">
              <summary className="cursor-pointer font-medium">
                可选：<span>费用估算单价</span>
              </summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="font-semibold" htmlFor="mp-currency">
                    币种
                  </label>
                  <select
                    className="h-9 w-full rounded-lg border border-input bg-surface px-2"
                    id="mp-currency"
                    onChange={(e) =>
                      setCurrency(e.target.value === 'USD' ? 'USD' : 'CNY')
                    }
                    value={currency}
                  >
                    <option value="CNY">CNY</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="font-semibold" htmlFor="mp-in-price">
                    输入单价 (/1M)
                  </label>
                  <Input
                    id="mp-in-price"
                    onChange={(e) => setInputPrice(e.target.value)}
                    min={0}
                    step="any"
                    type="number"
                    value={inputPrice}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-semibold" htmlFor="mp-out-price">
                    输出单价 (/1M)
                  </label>
                  <Input
                    id="mp-out-price"
                    onChange={(e) => setOutputPrice(e.target.value)}
                    min={0}
                    step="any"
                    type="number"
                    value={outputPrice}
                  />
                </div>
              </div>
            </details>
            <DialogFooter>
              <Button
                onClick={() => setModalOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button
                disabled={createProfile.isPending || updateProfile.isPending}
                type="submit"
              >
                保存模型
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 测连二次确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setTestConfirmId(null);
        }}
        open={testConfirmId !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认发起模型连通性测试？</DialogTitle>
            <DialogDescription>
              该检测将发送一次最小探活请求，可能产生极少量 Token 费用。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setTestConfirmId(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={testConnection.isPending}
              onClick={() => void confirmTest()}
              type="button"
            >
              确认检测
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认弹窗 */}
      <Dialog
        onOpenChange={(v) => {
          if (!v) setDeleteTarget(null);
        }}
        open={deleteTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除模型配置「{deleteTarget?.name}」？</DialogTitle>
            <DialogDescription>
              删除后引用该模型的项目将自动回退至全局默认模型。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setDeleteTarget(null)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={deleteProfile.isPending}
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
