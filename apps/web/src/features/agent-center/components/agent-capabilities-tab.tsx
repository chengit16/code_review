'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Plus } from 'lucide-react';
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
  useCheckMcpServiceMutation,
  useCreateAgentSkillMutation,
  useCreateMcpServiceMutation,
  useToggleMcpServiceMutation,
} from '../api/mutations';
import { agentCatalogQuery } from '../api/queries';

/** Tab 2: Skill 版本库与 MCP 外部工具服务注册管理。 */
export function AgentCapabilitiesTab({ canEdit }: { canEdit: boolean }) {
  const catalogQuery = useQuery(agentCatalogQuery());
  const createSkill = useCreateAgentSkillMutation();
  const createService = useCreateMcpServiceMutation();
  const toggleService = useToggleMcpServiceMutation();
  const checkService = useCheckMcpServiceMutation();

  const [skillOpen, setSkillOpen] = useState(false);
  const [skillName, setSkillName] = useState('');
  const [skillPattern, setSkillPattern] = useState('**/*');
  const [skillBody, setSkillBody] = useState('');

  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [mcpToken, setMcpToken] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const skills = Array.isArray(catalogQuery.data?.skills)
    ? (catalogQuery.data.skills as Array<Record<string, unknown>>)
    : [];
  const services = Array.isArray(catalogQuery.data?.services)
    ? (catalogQuery.data.services as Array<Record<string, unknown>>)
    : [];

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
        ...(mcpToken.trim() ? { token: mcpToken.trim() } : {}),
      });
      setMcpName('');
      setMcpEndpoint('');
      setMcpToken('');
      setMcpOpen(false);
      setNotice('已登记 MCP 服务');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '登记 MCP 服务失败');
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

      {/* Skill 版本库 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            Skill 能力版本库（{skills.length}）
          </CardTitle>
          {canEdit ? (
            <Button onClick={() => setSkillOpen(true)} size="sm">
              <Plus className="mr-1 size-3.5" />
              新增 Skill
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {catalogQuery.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : skills.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              暂无 Skill 记录。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>名称</TableHead>
                  <TableHead>匹配路径 Pattern</TableHead>
                  <TableHead>指令摘要</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {skills.map((sk) => (
                  <TableRow key={String(sk.id)}>
                    <TableCell className="font-mono text-xs">
                      #{String(sk.id)}
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      {String(sk.name ?? '')}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {String(sk.pattern ?? '**/*')}
                    </TableCell>
                    <TableCell className="max-w-md truncate text-xs text-muted">
                      {String(sk.body ?? '')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* MCP 工具服务 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            MCP 工具服务（{services.length}）
          </CardTitle>
          {canEdit ? (
            <Button onClick={() => setMcpOpen(true)} size="sm">
              <Plus className="mr-1 size-3.5" />
              登记 MCP 服务
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {services.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              暂无已登记的 MCP 工具服务。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>服务地址</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((svc) => {
                  const id = Number(svc.id);
                  const enabled = svc.enabled !== false;
                  return (
                    <TableRow key={id}>
                      <TableCell className="font-medium text-foreground">
                        {String(svc.name ?? `MCP #${id}`)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted">
                        {String(svc.endpoint ?? '—')}
                      </TableCell>
                      <TableCell>
                        <Badge variant={enabled ? 'success' : 'secondary'}>
                          {enabled ? '已启用' : '已停用'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {canEdit ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              disabled={checkService.isPending}
                              onClick={() => checkService.mutate(id)}
                              size="sm"
                              variant="outline"
                            >
                              <Activity className="mr-1 size-3" />
                              连通与发现工具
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
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 新增 Skill 弹窗 */}
      <Dialog onOpenChange={setSkillOpen} open={skillOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增 Skill 能力版本</DialogTitle>
            <DialogDescription>
              填写名称、文件匹配 Pattern 与审查规范正文。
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
              className="min-h-28 w-full rounded-lg border border-input bg-surface px-3 py-2 text-xs"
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

      {/* 登记 MCP 弹窗 */}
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
            <Input
              aria-label="访问令牌"
              onChange={(e) => setMcpToken(e.target.value)}
              placeholder="Bearer Token（可选）"
              type="password"
              value={mcpToken}
            />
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
