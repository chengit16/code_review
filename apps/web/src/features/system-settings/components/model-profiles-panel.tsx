'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  FlaskConical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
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
  { value: 'dashscope', label: '阿里云百炼 (dashscope)' },
  { value: 'openai', label: 'OpenAI (openai)' },
  { value: 'anthropic', label: 'Anthropic (anthropic)' },
  { value: 'openai_compatible', label: 'OpenAI 兼容网关 (openai_compatible)' },
] as const;

const REASONING_EFFORT_OPTIONS = [
  { value: '', label: '默认（不指定）' },
  { value: 'low', label: 'Low（轻量推理）' },
  { value: 'medium', label: 'Medium（均衡）' },
  { value: 'high', label: 'High（深度推理）' },
  { value: 'max', label: 'Max（最大推理）' },
] as const;

function isActiveProfile(item: Record<string, unknown>): boolean {
  return Boolean(item.enabled ?? item.is_active ?? item.active);
}

/** 评审模型配置面板：1:1 对齐 8781 卡片网格、默认置顶、三态筛选、连通性状态徽章与弹窗二次确认。 */
export function ModelProfilesPanel({ canEdit }: { canEdit: boolean }) {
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
  const [provider, setProvider] = useState('openai_compatible');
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

  const usageMap = (usageQuery.data ?? {}) as Record<string, unknown>;

  function openCreate() {
    setEditingId(null);
    setName('');
    setProvider('openai_compatible');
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

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">
            评审模型配置（{allProfiles.length}）
          </CardTitle>
          <div className="flex items-center gap-1">
            {(
              [
                ['all', '全部', allProfiles.length],
                ['default', '默认', defaultCount],
                ['standby', '备用', standbyCount],
              ] as const
            ).map(([val, label, count]) => (
              <Button
                key={val}
                onClick={() => setStatusFilter(val)}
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
          <Input
            aria-label="筛选模型配置"
            className="h-8 w-44 text-xs"
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索名称或模型…"
            value={keyword}
          />
          {canEdit ? (
            <Button onClick={openCreate} size="sm">
              <Plus className="mr-1 size-3.5" />
              新增模型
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

        {modelsQuery.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : profiles.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            暂无符合条件的评审模型配置。
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {profiles.map((item) => {
              const id = Number(item.id);
              const isActive = isActiveProfile(item);
              const profileName = String(item.name ?? `模型 #${id}`);
              const usageCount = Number(usageMap[String(id)] ?? 0);
              const latestCheck = latestCheckByProfile.get(id);
              const chkStatus = String(latestCheck?.status ?? '');
              const chkPassed =
                chkStatus === 'passed' ||
                chkStatus === 'ok' ||
                chkStatus === 'succeeded';

              return (
                <div
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-4 text-xs transition-colors ${
                    isActive
                      ? 'border-accent/60 bg-accent/5'
                      : 'border-border bg-surface'
                  }`}
                  key={id}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-foreground">
                          {profileName}
                        </div>
                        <div className="font-mono text-[11px] text-muted">
                          {String(item.model ?? '—')}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {isActive ? (
                          <Badge variant="success">默认启用</Badge>
                        ) : (
                          <Badge variant="secondary">备用</Badge>
                        )}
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
                                ? '连通失败'
                                : chkStatus}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="space-y-1 rounded-lg bg-secondary/25 px-2.5 py-2 text-[11px] text-muted">
                      <div className="flex justify-between gap-2">
                        <span>提供方</span>
                        <span className="font-mono text-foreground">
                          {String(item.provider ?? '—')}
                        </span>
                      </div>
                      {item.reasoning_effort ? (
                        <div className="flex justify-between gap-2">
                          <span>推理强度</span>
                          <span className="text-foreground">
                            {String(item.reasoning_effort)}
                          </span>
                        </div>
                      ) : null}
                      <div className="flex justify-between gap-2">
                        <span>单价 (/1M)</span>
                        <span className="text-foreground">
                          {item.input_price_per_million != null
                            ? `${String(item.price_currency ?? 'CNY')} ${String(item.input_price_per_million)} / ${String(item.output_price_per_million ?? '-')}`
                            : '未设置'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>项目引用</span>
                        <span className="text-foreground">
                          {usageCount > 0 ? `${usageCount} 个项目` : '暂无指定'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border pt-2.5">
                    <Button
                      disabled={testConnection.isPending}
                      onClick={() => setTestConfirmId(id)}
                      size="sm"
                      variant="outline"
                    >
                      <FlaskConical className="mr-1 size-3" />
                      测连
                    </Button>
                    <div className="flex items-center gap-1">
                      {canEdit && !isActive ? (
                        <Button
                          disabled={activateProfile.isPending}
                          onClick={() => activateProfile.mutate(id)}
                          size="sm"
                          variant="outline"
                        >
                          <CheckCircle2 className="mr-1 size-3" />
                          设为默认
                        </Button>
                      ) : null}
                      {canEdit ? (
                        <>
                          <Button
                            aria-label={`编辑模型 ${profileName}`}
                            onClick={() => openEdit(item)}
                            size="sm"
                            variant="ghost"
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          {!isActive ? (
                            <Button
                              aria-label={`删除模型 ${profileName}`}
                              disabled={deleteProfile.isPending}
                              onClick={() =>
                                setDeleteTarget({ id, name: profileName })
                              }
                              size="sm"
                              variant="ghost"
                            >
                              <Trash2 className="size-3.5 text-danger" />
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {/* 新增/编辑模型弹窗 */}
      <Dialog onOpenChange={setModalOpen} open={modalOpen}>
        <DialogContent className="max-w-[650px]">
          <DialogHeader>
            <DialogTitle>
              {editingId === null
                ? '新增模型'
                : `编辑 ${editingProfile?.name ?? `#${editingId}`}`}
            </DialogTitle>
            <DialogDescription className="sr-only">
              配置评审使用的模型。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleSave}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mp-name">
                  配置名称
                </label>
                <Input
                  id="mp-name"
                  onChange={(e) => setName(e.target.value)}
                  required
                  value={name}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mp-provider">
                  Provider
                </label>
                <select
                  className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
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
              className="rounded-lg border border-border px-3 py-2"
              onToggle={(event) => setIsEndpointOpen(event.currentTarget.open)}
              open={isEndpointOpen}
            >
              <summary className="cursor-pointer font-medium">
                自定义服务端点
              </summary>
              <div className="mt-3">
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mp-url">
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
            <div className="space-y-1">
              <label className="font-medium" htmlFor="mp-key">
                API Key{editingId !== null ? '（留空沿用已保存密钥）' : ''}
              </label>
              <SecretInput
                id="mp-key"
                secretLabel=" API Key"
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                value={apiKey}
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-medium" htmlFor="mp-model">
                  模型 ID
                </label>
                <Button
                  disabled={fetchCatalog.isPending}
                  onClick={() => void handleFetchCatalog()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <Search className="mr-1 size-3" />
                  {fetchCatalog.isPending ? '拉取中…' : '自动拉取模型目录'}
                </Button>
              </div>
              <Input
                id="mp-model"
                onChange={(e) => setModelName(e.target.value)}
                placeholder="例如 gpt-5.4 或 deepseek-chat（可留空先存草稿）"
                value={modelName}
              />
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
            <div className="space-y-1">
              <label className="font-medium" htmlFor="mp-reasoning">
                推理强度（Reasoning Effort）
              </label>
              <select
                className="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-xs"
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
            <details className="rounded-lg border border-border px-3 py-2">
              <summary className="cursor-pointer font-medium">
                费用估算单价
              </summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mp-currency">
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
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mp-in-price">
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
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mp-out-price">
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
                保存模型配置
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
