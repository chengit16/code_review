'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Copy,
  Inbox,
  Search,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  useCheckMcpServiceMutation,
  useCreateAgentSkillMutation,
  useCreateMcpServiceMutation,
  useGrantMcpToolMutation,
  useRevokeMcpToolMutation,
  useToggleMcpServiceMutation,
} from '../api/mutations';
import {
  agentCapabilityCheckQuery,
  agentCatalogQuery,
  agentRepositoriesQuery,
} from '../api/queries';

/** Tab 2: Skill 名称分组版本卡片库（搜索/展开正文/克隆新版本）与 MCP 工具服务（异步检测轮询 + 按项目授权矩阵）。 */
export function AgentCapabilitiesTab({ canEdit }: { canEdit: boolean }) {
  const catalogQuery = useQuery(agentCatalogQuery());
  const reposQuery = useQuery(agentRepositoriesQuery());

  const createSkill = useCreateAgentSkillMutation();
  const createService = useCreateMcpServiceMutation();
  const toggleService = useToggleMcpServiceMutation();
  const checkService = useCheckMcpServiceMutation();
  const grantTool = useGrantMcpToolMutation();
  const revokeTool = useRevokeMcpToolMutation();

  const [skillKeyword, setSkillKeyword] = useState('');
  const [skillSearchDraft, setSkillSearchDraft] = useState('');
  const [expandedSkillIds, setExpandedSkillIds] = useState<number[]>([]);
  const [expandedHistoryGroups, setExpandedHistoryGroups] = useState<string[]>(
    [],
  );

  const [skillOpen, setSkillOpen] = useState(false);
  const [skillName, setSkillName] = useState('');
  const [skillPattern, setSkillPattern] = useState('**/*');
  const [skillBody, setSkillBody] = useState('');

  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [mcpToken, setMcpToken] = useState('');
  const [mcpTimeout, setMcpTimeout] = useState('15');

  const [pollingCheckId, setPollingCheckId] = useState<number | null>(null);
  const [grantServiceId, setGrantServiceId] = useState<number | null>(null);
  const [grantRepoId, setGrantRepoId] = useState('');
  const [grantToolName, setGrantToolName] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const checkPollQuery = useQuery({
    ...agentCapabilityCheckQuery(pollingCheckId ?? 0),
    enabled: pollingCheckId !== null,
  });

  const skills = Array.isArray(catalogQuery.data?.skills)
    ? (catalogQuery.data.skills as Array<Record<string, unknown>>)
    : [];
  const services = Array.isArray(catalogQuery.data?.services)
    ? (catalogQuery.data.services as Array<Record<string, unknown>>)
    : [];
  const repositories = reposQuery.data ?? [];

  // 按 Skill 名称分组，最新版本号排在首位
  const skillGroups = useMemo(() => {
    const kw = skillKeyword.trim().toLowerCase();
    const map = new Map<string, Array<Record<string, unknown>>>();
    for (const sk of skills) {
      const name = String(sk.name ?? `Skill #${String(sk.id)}`);
      if (
        kw &&
        ![name, String(sk.pattern ?? ''), String(sk.body ?? '')]
          .join(' ')
          .toLowerCase()
          .includes(kw)
      ) {
        continue;
      }
      const list = map.get(name) ?? [];
      list.push(sk);
      map.set(name, list);
    }
    return Array.from(map.entries()).map(([groupName, versions]) => ({
      name: groupName,
      versions: [...versions].sort((a, b) => Number(b.id) - Number(a.id)),
    }));
  }, [skills, skillKeyword]);

  function openCloneSkill(sk?: Record<string, unknown>) {
    setErrorMsg(null);
    if (sk) {
      setSkillName(String(sk.name ?? ''));
      setSkillPattern(String(sk.pattern ?? '**/*'));
      setSkillBody(String(sk.body ?? ''));
    } else {
      setSkillName('');
      setSkillPattern('**/*');
      setSkillBody('');
    }
    setSkillOpen(true);
  }

  async function handleCreateSkill(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await createSkill.mutateAsync({
        name: skillName.trim(),
        pattern: skillPattern.trim() || '**/*',
        body: skillBody.trim(),
      });
      setSkillName('');
      setSkillBody('');
      setSkillOpen(false);
      setNotice('已新增 Skill 版本');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建 Skill 失败');
    }
  }

  async function handleCreateMcp(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setErrorMsg(null);
    try {
      await createService.mutateAsync({
        name: mcpName.trim(),
        endpoint: mcpEndpoint.trim(),
        timeout_seconds: Math.max(3, Number(mcpTimeout) || 15),
        ...(mcpToken.trim() ? { token: mcpToken.trim() } : {}),
      });
      setMcpName('');
      setMcpEndpoint('');
      setMcpToken('');
      setMcpTimeout('15');
      setMcpOpen(false);
      setNotice('已登记 MCP 服务');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '登记 MCP 服务失败');
    }
  }

  async function handleCheckService(serviceId: number) {
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = (await checkService.mutateAsync(serviceId)) as unknown as
        | Record<string, unknown>
        | undefined;
      const cid = Number(res?.id ?? res?.check_id ?? 0);
      if (cid > 0) setPollingCheckId(cid);
      setNotice(`已发起 MCP 服务 #${serviceId} 连通与工具发现任务`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发起连通检测失败');
    }
  }

  async function handleGrantTool(serviceId: number) {
    if (!grantRepoId || !grantToolName.trim()) return;
    setNotice(null);
    setErrorMsg(null);
    try {
      await grantTool.mutateAsync({
        serviceId,
        body: {
          repository_id: Number(grantRepoId),
          tool: grantToolName.trim(),
        },
      });
      setNotice('已授予项目调用该 MCP 工具的权限');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '授予权限失败');
    }
  }

  async function handleRevokeTool(
    serviceId: number,
    repositoryId: number,
    tool: string,
  ) {
    setNotice(null);
    setErrorMsg(null);
    try {
      await revokeTool.mutateAsync({ serviceId, repositoryId, tool });
      setNotice(`已撤销工具 ${tool} 的项目授权`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '撤销权限失败');
    }
  }

  return (
    <div className="space-y-4">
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

      {pollingCheckId !== null && checkPollQuery.data ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-2 text-xs">
          <span>
            最近一次 MCP 探测 #{pollingCheckId} 状态：
            <strong>{String(checkPollQuery.data.status ?? 'running')}</strong>
            {checkPollQuery.data.error ? (
              <span className="ml-2 text-danger">
                {String(checkPollQuery.data.error)}
              </span>
            ) : null}
          </span>
          <Button
            onClick={() => setPollingCheckId(null)}
            size="sm"
            variant="ghost"
          >
            关闭提示
          </Button>
        </div>
      ) : null}

      {/* Skill 名称分组版本卡片库 */}
      <section aria-labelledby="agent-skill-heading" className="space-y-3">
        <h2 className="text-sm font-semibold" id="agent-skill-heading">
          Skill
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted">
            {new Set(skills.map((skill) => skill.name ?? skill.id)).size} 项
            Skill（共 {skills.length} 个版本）
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <form
              className="flex min-w-0"
              onSubmit={(event) => {
                event.preventDefault();
                setSkillKeyword(skillSearchDraft.trim());
              }}
            >
              <Input
                aria-label="搜索 Skill"
                className="h-10 w-48 min-w-0 rounded-r-none rounded-l-md bg-surface text-sm sm:w-56"
                onChange={(event) => {
                  const value = event.target.value;
                  setSkillSearchDraft(value);
                  if (!value) setSkillKeyword('');
                }}
                placeholder="搜索名称、匹配式或检查步骤…"
                type="search"
                value={skillSearchDraft}
              />
              <Button
                aria-label="搜索"
                className="-ml-px size-10 rounded-l-none rounded-r-md bg-surface"
                size="icon"
                type="submit"
                variant="outline"
              >
                <Search className="size-4" />
              </Button>
            </form>
            {canEdit ? (
              <Button
                onClick={() => openCloneSkill()}
                className="rounded-md"
                size="lg"
              >
                新建 Skill
              </Button>
            ) : null}
          </div>
        </div>
        <div>
          {catalogQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : catalogQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              读取 Skill 与 MCP 服务失败，请重试。
            </p>
          ) : skillGroups.length === 0 ? (
            <p className="rounded-lg border border-accent/45 bg-accent/10 px-3 py-2.5 text-sm">
              {skillKeyword ? '暂无符合条件的 Skill 记录' : '尚未发布 Skill'}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {skillGroups.map((group) => {
                const latest = group.versions[0];
                if (!latest) return null;
                const latestId = Number(latest.id);
                const bodyExpanded = expandedSkillIds.includes(latestId);
                const historyOpen = expandedHistoryGroups.includes(group.name);
                const olderVersions = group.versions.slice(1);

                return (
                  <div
                    className="space-y-2 rounded-xl border border-border bg-surface p-3.5 text-xs"
                    key={group.name}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-semibold text-foreground">
                            {group.name}
                          </span>
                          <Badge variant="outline">v#{latestId}</Badge>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted">
                          {String(latest.pattern ?? '**/*')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        {canEdit ? (
                          <Button
                            onClick={() => openCloneSkill(latest)}
                            size="sm"
                            variant="outline"
                          >
                            <Copy className="mr-1 size-3" />
                            克隆新版本
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <div
                      className={`whitespace-pre-wrap rounded-lg bg-secondary/20 p-2.5 text-[11px] leading-relaxed text-foreground/90 ${
                        bodyExpanded ? '' : 'line-clamp-3'
                      }`}
                    >
                      {String(latest.body ?? '')}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <Button
                        onClick={() =>
                          setExpandedSkillIds((prev) =>
                            prev.includes(latestId)
                              ? prev.filter((id) => id !== latestId)
                              : [...prev, latestId],
                          )
                        }
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {bodyExpanded ? '收起正文' : '展开完整正文'}
                      </Button>

                      {olderVersions.length > 0 ? (
                        <Button
                          onClick={() =>
                            setExpandedHistoryGroups((prev) =>
                              prev.includes(group.name)
                                ? prev.filter((n) => n !== group.name)
                                : [...prev, group.name],
                            )
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {historyOpen ? (
                            <ChevronUp className="mr-1 size-3" />
                          ) : (
                            <ChevronDown className="mr-1 size-3" />
                          )}
                          历史版本 ({olderVersions.length})
                        </Button>
                      ) : null}
                    </div>

                    {historyOpen && olderVersions.length > 0 ? (
                      <div className="space-y-1.5 border-t border-border pt-2">
                        {olderVersions.map((ov) => (
                          <div
                            className="flex items-center justify-between rounded border border-border bg-secondary/10 px-2.5 py-1.5"
                            key={String(ov.id)}
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-mono font-medium">
                                v#{String(ov.id)}
                              </span>
                              <span className="ml-2 font-mono text-[11px] text-muted">
                                {String(ov.pattern ?? '**/*')}
                              </span>
                            </div>
                            {canEdit ? (
                              <Button
                                onClick={() => openCloneSkill(ov)}
                                size="sm"
                                variant="ghost"
                              >
                                基于此克隆
                              </Button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* MCP 工具服务卡片（已发现工具 + 按项目授权矩阵） */}
      <section
        aria-labelledby="agent-mcp-heading"
        className="space-y-3 border-t border-border pt-4"
      >
        <h2 className="text-sm font-semibold" id="agent-mcp-heading">
          MCP 服务
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted">
            {services.length} 个已登记服务
          </span>
          {canEdit ? (
            <Button
              className="rounded-md"
              onClick={() => setMcpOpen(true)}
              size="lg"
            >
              登记 MCP 服务
            </Button>
          ) : null}
        </div>
        <div>
          {catalogQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : catalogQuery.isError ? null : services.length === 0 ? (
            <div className="space-y-3 py-8 text-center text-sm text-muted">
              <Inbox
                aria-hidden="true"
                className="mx-auto size-12 text-border"
                strokeWidth={1}
              />
              <p className="font-semibold">尚未登记 MCP 服务</p>
              <p>登记后可测试连接、发现只读工具，再为仓库授权。</p>
            </div>
          ) : (
            <div className="space-y-3">
              {services.map((svc) => {
                const id = Number(svc.id);
                const enabled = svc.enabled !== false;
                const tools = Array.isArray(svc.tools)
                  ? (svc.tools as unknown[]).map((t) =>
                      typeof t === 'string'
                        ? t
                        : String((t as Record<string, unknown>).name ?? ''),
                    )
                  : [];
                const grants = Array.isArray(svc.grants)
                  ? (svc.grants as Array<Record<string, unknown>>)
                  : [];
                const isGrantOpen = grantServiceId === id;

                return (
                  <div
                    className="space-y-3 rounded-xl border border-border bg-surface p-4 text-xs"
                    key={id}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {String(svc.name ?? `MCP #${id}`)}
                          </span>
                          <Badge variant={enabled ? 'success' : 'secondary'}>
                            {enabled ? '已启用' : '已停用'}
                          </Badge>
                          {svc.timeout_seconds ? (
                            <span className="text-[11px] text-muted">
                              超时 {String(svc.timeout_seconds)}s
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted">
                          {String(svc.endpoint ?? '—')}
                        </div>
                      </div>
                      {canEdit ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            disabled={checkService.isPending}
                            onClick={() => void handleCheckService(id)}
                            size="sm"
                            variant="outline"
                          >
                            <Activity className="mr-1 size-3" />
                            连通与发现工具
                          </Button>
                          <Button
                            onClick={() => {
                              setGrantServiceId(isGrantOpen ? null : id);
                              setGrantToolName(tools[0] ?? '');
                              setGrantRepoId(
                                repositories[0]
                                  ? String(repositories[0].id)
                                  : '',
                              );
                            }}
                            size="sm"
                            variant="outline"
                          >
                            <ShieldCheck className="mr-1 size-3" />
                            项目授权 ({grants.length})
                          </Button>
                          <Button
                            disabled={toggleService.isPending}
                            onClick={() =>
                              toggleService.mutate({
                                serviceId: id,
                                enabled: !enabled,
                              })
                            }
                            size="sm"
                            variant="outline"
                          >
                            {enabled ? '停用' : '启用'}
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {/* 已发现工具列表 */}
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-muted">
                        已发现工具 ({tools.length})
                      </div>
                      {tools.length === 0 ? (
                        <p className="text-[11px] text-muted">
                          尚未发现工具，点击「连通与发现工具」探测服务端工具清单。
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {tools.map((toolName) => (
                            <Badge key={toolName} variant="outline">
                              {toolName}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 项目授权矩阵 */}
                    {isGrantOpen || grants.length > 0 ? (
                      <div className="space-y-2 rounded-lg border border-border bg-secondary/15 p-3">
                        <div className="font-medium text-foreground">
                          项目工具调用授权（白名单）
                        </div>
                        {grants.length === 0 ? (
                          <p className="text-[11px] text-muted">
                            暂未授权任何项目调用此 MCP 工具。
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {grants.map((g) => {
                              const rid = Number(g.repository_id ?? 0);
                              const tname = String(g.tool ?? '');
                              const rname =
                                repositories.find((r) => r.id === rid)?.name ??
                                `项目 #${rid}`;
                              return (
                                <span
                                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[11px]"
                                  key={`${rid}-${tname}`}
                                >
                                  <span className="font-medium">{rname}</span>
                                  <code className="font-mono text-muted">
                                    {tname}
                                  </code>
                                  {canEdit ? (
                                    <button
                                      aria-label={`撤销 ${rname} 对 ${tname} 的授权`}
                                      className="text-danger hover:opacity-80"
                                      onClick={() =>
                                        void handleRevokeTool(id, rid, tname)
                                      }
                                      type="button"
                                    >
                                      <ShieldOff className="size-3" />
                                    </button>
                                  ) : null}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {canEdit && isGrantOpen ? (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <select
                              aria-label="授权目标项目"
                              className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                              onChange={(e) => setGrantRepoId(e.target.value)}
                              value={grantRepoId}
                            >
                              <option value="">选择项目</option>
                              {repositories.map((repo) => (
                                <option key={repo.id} value={String(repo.id)}>
                                  {repo.name}
                                </option>
                              ))}
                            </select>
                            {tools.length > 0 ? (
                              <select
                                aria-label="授权工具"
                                className="h-8 rounded-md border border-input bg-surface px-2 text-xs"
                                onChange={(e) =>
                                  setGrantToolName(e.target.value)
                                }
                                value={grantToolName}
                              >
                                {tools.map((t) => (
                                  <option key={t} value={t}>
                                    {t}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <Input
                                aria-label="授权工具名"
                                className="h-8 w-40 text-xs"
                                onChange={(e) =>
                                  setGrantToolName(e.target.value)
                                }
                                placeholder="工具名称"
                                value={grantToolName}
                              />
                            )}
                            <Button
                              disabled={
                                grantTool.isPending ||
                                !grantRepoId ||
                                !grantToolName.trim()
                              }
                              onClick={() => void handleGrantTool(id)}
                              size="sm"
                              type="button"
                            >
                              授予权限
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 新增/克隆 Skill 弹窗 */}
      <Dialog onOpenChange={setSkillOpen} open={skillOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增 Skill 能力版本</DialogTitle>
            <DialogDescription>
              同名 Skill 保存后会生成新的不可变版本，历史方案仍保留原版本快照。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleCreateSkill}>
            <Input
              aria-label="Skill 名称"
              onChange={(e) => setSkillName(e.target.value)}
              placeholder="例如：sql-safety-check"
              required
              value={skillName}
            />
            <Input
              aria-label="路径 Pattern"
              onChange={(e) => setSkillPattern(e.target.value)}
              placeholder="**/*.ts"
              value={skillPattern}
            />
            <textarea
              aria-label="Skill 正文"
              className="min-h-32 w-full rounded-lg border border-input bg-surface px-3 py-2 text-xs"
              onChange={(e) => setSkillBody(e.target.value)}
              placeholder="详细描述该 Skill 的检查逻辑与输出要求…"
              required
              value={skillBody}
            />
            <DialogFooter>
              <Button
                onClick={() => setSkillOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createSkill.isPending} type="submit">
                保存 Skill
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 登记 MCP 弹窗（含 timeout_seconds） */}
      <Dialog onOpenChange={setMcpOpen} open={mcpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>登记外部 MCP 工具服务</DialogTitle>
            <DialogDescription>
              凭据仅写入后端安全存储，不回显明文。
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3 text-xs" onSubmit={handleCreateMcp}>
            <Input
              aria-label="MCP 服务名称"
              onChange={(e) => setMcpName(e.target.value)}
              placeholder="例如：code-search-mcp"
              required
              value={mcpName}
            />
            <Input
              aria-label="MCP Endpoint"
              onChange={(e) => setMcpEndpoint(e.target.value)}
              placeholder="https://mcp.internal/sse"
              required
              value={mcpEndpoint}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                aria-label="访问令牌"
                onChange={(e) => setMcpToken(e.target.value)}
                placeholder="Bearer Token（可选）"
                type="password"
                value={mcpToken}
              />
              <Input
                aria-label="调用超时（秒）"
                min={3}
                onChange={(e) => setMcpTimeout(e.target.value)}
                placeholder="超时秒数（默认 15）"
                type="number"
                value={mcpTimeout}
              />
            </div>
            <DialogFooter>
              <Button
                onClick={() => setMcpOpen(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createService.isPending} type="submit">
                确认登记
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
