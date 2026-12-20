'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { v2AuditEventsQuery } from '../api/queries';

export function ControlPlaneAuditView() {
  const v2Query = useQuery(v2AuditEventsQuery());
  const v2Items = v2Query.data?.items ?? [];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">v2 控制面审计记录</CardTitle>
      </CardHeader>
      <CardContent>
        {v2Query.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : v2Items.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            暂无 v2 审计记录。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>请求 ID</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>请求方法与路径</TableHead>
                  <TableHead>状态码</TableHead>
                  <TableHead>耗时</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v2Items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.requestId}
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {item.actorId ?? 'anonymous'}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      <Badge className="mr-1.5" variant="outline">
                        {item.method}
                      </Badge>
                      {item.path}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.statusCode < 400 ? 'success' : 'destructive'
                        }
                      >
                        {item.statusCode}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {item.durationMs}ms
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
