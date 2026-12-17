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
  useActivateModelProfileMutation,
  useCreateModelProfileMutation,
  useDeleteModelProfileMutation,
  useFetchModelCatalogMutation,
  useTestModelConnectionMutation,
  useUpdateModelProfileMutation,
} from '../api/mutations';
import { modelProfilesQuery, modelProfileUsageQuery } from '../api/queries';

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

/** 评审模型配置面板：支持增删改、自动拉取模型目录、推理强度、价格币种、激活默认与连通性测试。 */
export function ModelProfilesPanel({ canEdit }: { canEdit: boolean }) {
  const modelsQuery = useQuery(modelProfilesQuery());
  const usageQuery = useQuery(modelProfileUsageQuery());

  const createProfile = useCreateModelProfileMutation();
  const updateProfile = useUpdateModelProfileMutation();
  const deleteProfile = useDeleteModelProfileMutation();
  const activateProfile = useActivateModelProfileMutation();
  const fetchCatalog = useFetchModelCatalogMutation();
  const testConnection = useTestModelConnectionMutation();

  const [keyword, setKeyword] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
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

  const profiles = (modelsQuery.data ?? []).filter((item) => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return true;
    return [item.name, item.model, item.provider, item.base_url]
      .map((v) => String(v ?? ''))
      .join(' ')
      .toLowerCase()
      .includes(kw);
  });

  const usageMap = (usageQuery.data ?? {}) as Record<string, unknown>;

  function openCreate() {
    setEditingId(null);
    setName('');
    setProvider('openai_compatible');
    setBaseUrl('');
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

  async function handleTest(profileId: number) {
    if (
      !window.confirm(
        '测试连通性将发送一次最小探活请求并可能产生极少量费用，继续？',
      )
    ) {
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    try {
      await testConnection.mutateAsync(profileId);
      setNotice(`已触发模型 #${profileId} 的连通性检测`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起连通性检测失败');
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">
          评审模型配置（{profiles.length}）
        </CardTitle>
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
          <Skeleton className="h-24 w-full" />
        ) : profiles.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            暂无评审模型配置。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>配置名称</TableHead>
                  <TableHead>提供方 / 模型</TableHead>
                  <TableHead>单价（每百万 Token）</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {profiles.map((item) => {
                  const id = Number(item.id);
                  const isActive = Boolean(
                    item.enabled ?? item.is_active ?? item.active,
                  );
                  const usageCount = Number(usageMap[String(id)] ?? 0);
                  return (
                    <TableRow key={id}>
                      <TableCell>
                        <div className="font-medium text-foreground">
                          {String(item.name ?? `模型 #${id}`)}
                        </div>
                        {usageCount > 0 ? (
                          <div className="text-[11px] text-muted">
                            被 {usageCount} 个项目引用
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-xs text-foreground">
                          {String(item.model ?? '—')}
                        </div>
                        <div className="text-[11px] text-muted">
                          {String(item.provider ?? '—')}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted">
                        {item.input_price_per_million != null
                          ? `${String(item.price_currency ?? 'CNY')} ${String(item.input_price_per_million)} / ${String(item.output_price_per_million ?? '-')}`
                          : '未设置'}
                      </TableCell>
                      <TableCell>
                        {isActive ? (
                          <Badge variant="success">默认启用</Badge>
                        ) : (
                          <Badge variant="secondary">备用</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            disabled={testConnection.isPending}
                            onClick={() => void handleTest(id)}
                            size="sm"
                            variant="outline"
                          >
                            <FlaskConical className="mr-1 size-3" />
                            测连
                          </Button>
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
                                aria-label={`编辑模型 ${String(item.name ?? id)}`}
                                onClick={() => openEdit(item)}
                                size="sm"
                                variant="ghost"
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                              {!isActive ? (
                                <Button
                                  aria-label={`删除模型 ${String(item.name ?? id)}`}
                                  disabled={deleteProfile.isPending}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `确认删除模型配置「${String(item.name ?? id)}」？`,
                                      )
                                    ) {
                                      deleteProfile.mutate(id);
                                    }
                                  }}
                                  size="sm"
                                  variant="ghost"
                                >
                                  <Trash2 className="size-3.5 text-danger" />
                                </Button>
                              ) : null}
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
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingId === null
                ? '新增评审模型配置'
                : `编辑模型 #${editingId}`}
            </DialogTitle>
            <DialogDescription>
              支持 OpenAI 兼容网关，支持拉取服务端模型目录，编辑时留空 API Key
              保留原密文。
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
            <div className="space-y-1">
              <label className="font-medium" htmlFor="mp-key">
                API Key{editingId !== null ? '（留空沿用已保存密钥）' : ''}
              </label>
              <Input
                id="mp-key"
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                type="password"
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
            <div className="grid grid-cols-3 gap-2">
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
                  step="0.01"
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
                  step="0.01"
                  type="number"
                  value={outputPrice}
                />
              </div>
            </div>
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
    </Card>
  );
}
