'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Pencil, Plus, Search, Star, Trash2 } from 'lucide-react';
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
import { cn } from '@/lib/utils';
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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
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

  function handleActivate(id: number, profileName: string) {
    if (
      !window.confirm(
        `将“${profileName}”设为全局默认模型？继承全局默认配置的项目将使用此模型。`,
      )
    ) {
      return;
    }
    activateProfile.mutate(id);
  }

  return (
    <Card className="rounded-xl border-card-border p-4 sm:px-[18px]">
      {actionHost ? createPortal(createAction, actionHost) : null}
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 px-0 pt-0 pb-3.5">
        <SegmentedNav
          ariaLabel="评审模型范围筛选"
          items={[
            { value: 'all', label: '全部', count: allProfiles.length },
            { value: 'default', label: '全局默认', count: defaultCount },
            { value: 'standby', label: '非默认', count: standbyCount },
          ]}
          onChange={(val) => {
            setStatusFilter(val as 'all' | 'default' | 'standby');
            setPage(1);
          }}
          value={statusFilter}
        />

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative w-full sm:w-[268px]">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle"
            />
            <Input
              aria-label="搜索模型配置"
              className="h-9 w-full rounded-[7px] border-input bg-surface pl-8 text-[13px]"
              onChange={(event) => {
                setKeyword(event.target.value);
                setPage(1);
              }}
              placeholder="搜索模型名称、标识或端点"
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
            const profileName = String(item.name || '未命名模型');
            const isActive = isActiveProfile(item);
            const isDraft = !item.model || item.has_api_key === false;
            const check = latestCheckByProfile.get(id) as
              | ConnectionCheckRecord
              | undefined;
            const rawUsage = usageMap[String(id)];
            const usageCount = Array.isArray(rawUsage)
              ? rawUsage.length
              : Number(rawUsage ?? 0);
            return (
              <article
                className={cn(
                  'space-y-3 rounded-lg border p-3.5',
                  isActive
                    ? 'border-[#d6e4ff] bg-[#f5f9ff]'
                    : 'border-border bg-surface',
                )}
                key={id}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="break-words font-semibold">
                        {profileName}
                      </h2>
                      {isDraft ? (
                        <Badge className="text-[11px]" variant="warning">
                          草稿待补全
                        </Badge>
                      ) : null}
                    </div>
                    <code className="inline-block max-w-full truncate rounded-[5px] border border-[#e8eaed] bg-[#f5f6f8] px-2 py-0.5 text-xs text-[#374151]">
                      {String(item.model || '尚未填写模型标识')}
                    </code>
                  </div>
                  {isActive ? (
                    <Badge variant="default">全局默认</Badge>
                  ) : (
                    <span className="text-xs text-muted">非默认</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted tabular-nums">
                    项目指定：
                    {usageQuery.isSuccess ? `${usageCount} 个项目` : '待确认'}
                  </span>
                  <ConnectionCheckStatus check={check} dotUntested hideTime />
                </div>
                <div className="flex items-center justify-start border-t border-border pt-2.5">
                  <TableIconActions>
                    <TableIconButton
                      disabled={testConnection.isPending || isDraft}
                      hint="测试连接"
                      icon={<Activity className="size-[15px]" />}
                      label={`测试连接 ${profileName}`}
                      onClick={() => setTestConfirmId(id)}
                    />
                    {canEdit ? (
                      <>
                        <TableIconButton
                          hint="编辑模型"
                          icon={<Pencil className="size-[15px]" />}
                          label={`编辑 ${profileName}`}
                          onClick={() => openEdit(item)}
                        />
                        <TableIconButton
                          active={isActive}
                          disabled={isActive || activateProfile.isPending}
                          hint={isActive ? '当前为全局默认' : '设为默认'}
                          icon={
                            <Star
                              className="size-[15px]"
                              fill={isActive ? 'currentColor' : 'none'}
                            />
                          }
                          label={
                            isActive
                              ? `${profileName} 当前为全局默认`
                              : `将 ${profileName} 设为默认`
                          }
                          onClick={() => handleActivate(id, profileName)}
                        />
                        <TableIconDivider />
                        <TableIconButton
                          disabled={isActive || deleteProfile.isPending}
                          hint={
                            isActive
                              ? '全局默认模型不可删除，请先切换其他默认模型'
                              : '删除模型'
                          }
                          icon={<Trash2 className="size-[15px]" />}
                          label={`删除 ${profileName}`}
                          onClick={() =>
                            setDeleteTarget({ id, name: profileName })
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
              {modelsQuery.isPending
                ? '正在读取模型配置…'
                : '暂无符合条件的评审模型配置'}
            </p>
          ) : null}
        </section>

        <div className="hidden overflow-x-auto md:block">
          <Table
            aria-busy={modelsQuery.isFetching}
            className="min-w-[760px] table-fixed bg-surface"
          >
            <TableHeader>
              <TableRow>
                <TableHead className="w-[20%]">名称</TableHead>
                <TableHead className="w-[24%]">模型</TableHead>
                <TableHead className="w-[15%]">使用范围</TableHead>
                <TableHead className="w-[14%]">项目指定</TableHead>
                <TableHead className="w-[15%]">连接测试</TableHead>
                <TableHead className="w-[156px] text-left">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => {
                const id = Number(item.id);
                const isActive = isActiveProfile(item);
                const profileName = String(item.name || '未命名模型');
                const isDraft = !item.model || item.has_api_key === false;
                const check = latestCheckByProfile.get(id) as
                  | ConnectionCheckRecord
                  | undefined;
                const rawUsage = usageMap[String(id)];
                const usageCount = Array.isArray(rawUsage)
                  ? rawUsage.length
                  : Number(rawUsage ?? 0);

                return (
                  <TableRow
                    className={cn(
                      isActive &&
                        'bg-[#f5f9ff] hover:bg-[#edf5ff] [&>td:first-child]:shadow-[inset_3px_0_0_#1677ff]',
                    )}
                    key={id}
                  >
                    <TableCell>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <strong
                          className="truncate text-[13.5px] font-semibold text-foreground"
                          title={profileName}
                        >
                          {profileName}
                        </strong>
                        {isDraft ? (
                          <Badge className="text-[11px]" variant="warning">
                            草稿待补全
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      {item.model ? (
                        <code
                          className={cn(
                            'inline-block max-w-full truncate rounded-[5px] border px-2 py-0.5 font-mono text-[12.5px] text-[#374151]',
                            isActive
                              ? 'border-[#d6e4ff] bg-surface'
                              : 'border-[#e8eaed] bg-[#f5f6f8]',
                          )}
                          title={String(item.model)}
                        >
                          {String(item.model)}
                        </code>
                      ) : (
                        <span className="text-xs text-subtle">
                          尚未填写模型标识
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {isActive ? (
                        <Badge variant="default">全局默认</Badge>
                      ) : (
                        <span className="text-[13px] text-muted">非默认</span>
                      )}
                    </TableCell>
                    <TableCell className="text-[13px] tabular-nums">
                      {usageQuery.isSuccess ? (
                        <span
                          className={
                            usageCount > 0
                              ? 'font-medium text-foreground'
                              : 'text-subtle'
                          }
                        >
                          {usageCount} 个项目
                        </span>
                      ) : (
                        <span className="text-subtle">待确认</span>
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
                          disabled={testConnection.isPending || isDraft}
                          hint="测试连接"
                          icon={<Activity className="size-[15px]" />}
                          label={`测试连接 ${profileName}`}
                          onClick={() => setTestConfirmId(id)}
                        />
                        {canEdit ? (
                          <>
                            <TableIconButton
                              hint="编辑模型"
                              icon={<Pencil className="size-[15px]" />}
                              label={`编辑 ${profileName}`}
                              onClick={() => openEdit(item)}
                            />
                            <TableIconButton
                              active={isActive}
                              disabled={isActive || activateProfile.isPending}
                              hint={isActive ? '当前为全局默认' : '设为默认'}
                              icon={
                                <Star
                                  className="size-[15px]"
                                  fill={isActive ? 'currentColor' : 'none'}
                                />
                              }
                              label={
                                isActive
                                  ? `${profileName} 当前为全局默认`
                                  : `将 ${profileName} 设为默认`
                              }
                              onClick={() => handleActivate(id, profileName)}
                            />
                            <TableIconDivider />
                            <TableIconButton
                              disabled={isActive || deleteProfile.isPending}
                              hint={
                                isActive
                                  ? '全局默认模型不可删除，请先切换其他默认模型'
                                  : '删除模型'
                              }
                              icon={<Trash2 className="size-[15px]" />}
                              label={`删除 ${profileName}`}
                              onClick={() =>
                                setDeleteTarget({ id, name: profileName })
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
