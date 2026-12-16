'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseProblemDetails } from '@/lib/api';
import { useActivateModelProfile } from '../api/mutations';
import {
  modelProfilesQuery,
  notificationTargetsQuery,
  reviewRulesQuery,
} from '../api/queries';

/** 系统设置集中视图：模型档案、飞书通知目标与评审规则分 Tab 管理。 */
export function SystemSettingsTabs() {
  const models = useQuery(modelProfilesQuery());
  const targets = useQuery(notificationTargetsQuery());
  const rules = useQuery(reviewRulesQuery());
  const activate = useActivateModelProfile();

  return (
    <Tabs defaultValue="models">
      <TabsList>
        <TabsTrigger value="models">
          模型档案（{models.data?.length ?? 0}）
        </TabsTrigger>
        <TabsTrigger value="notifications">
          飞书通知（{targets.data?.length ?? 0}）
        </TabsTrigger>
        <TabsTrigger value="rules">
          评审规则（{rules.data?.length ?? 0}）
        </TabsTrigger>
      </TabsList>

      <TabsContent value="models">
        {models.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : models.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载模型档案失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(models.error).message}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                onClick={() => models.refetch()}
                size="sm"
                variant="secondary"
              >
                重试
              </Button>
            </CardContent>
          </Card>
        ) : models.data.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无模型档案</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>档案名称</TableHead>
                  <TableHead>提供方 / 模型</TableHead>
                  <TableHead>推理强度</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {models.data.map((profile) => {
                  const isActive = profile.is_active ?? profile.active ?? false;
                  return (
                    <TableRow key={profile.id}>
                      <TableCell className="font-medium">
                        {profile.name || `#${profile.id}`}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted">
                        {profile.provider ?? '-'} / {profile.model ?? '-'}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {profile.reasoning_effort ?? 'default'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isActive ? 'success' : 'secondary'}>
                          {isActive ? '当前生效' : '备用'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {isActive ? null : (
                          <Button
                            disabled={activate.isPending}
                            onClick={() => activate.mutate(profile.id)}
                            size="sm"
                            variant="secondary"
                          >
                            设为生效
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        )}
      </TabsContent>

      <TabsContent value="notifications">
        {targets.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : targets.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载通知目标失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(targets.error).message}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : targets.data.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无飞书通知目标</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <Card className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>通道名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.data.map((target) => (
                  <TableRow key={target.id}>
                    <TableCell className="font-mono text-xs">
                      #{target.id}
                    </TableCell>
                    <TableCell className="font-medium">
                      {target.name || `Target #${target.id}`}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {target.kind ?? target.channel ?? 'feishu'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          (target.enabled ?? true) ? 'success' : 'secondary'
                        }
                      >
                        {(target.enabled ?? true) ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </TabsContent>

      <TabsContent value="rules">
        {rules.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : rules.isError ? (
          <Card className="border-danger/40">
            <CardHeader>
              <CardTitle className="text-danger">加载评审规则失败</CardTitle>
              <CardDescription role="alert">
                {parseProblemDetails(rules.error).message}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : rules.data.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无评审规则配置</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="space-y-4">
            {rules.data.map((rule, index) => (
              <Card key={rule.id ?? `rule-${index}`}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle>
                      {rule.repository_id === null ||
                      rule.repository_id === undefined
                        ? '全局默认评审规则'
                        : `项目规则 · ${rule.repository_name ?? `#${rule.repository_id}`}`}
                    </CardTitle>
                    {rule.updated_at ? (
                      <Badge variant="outline">{rule.updated_at}</Badge>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent>
                  <pre className="max-h-60 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-xs text-foreground">
                    {JSON.stringify(rule.content, null, 2)}
                  </pre>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
