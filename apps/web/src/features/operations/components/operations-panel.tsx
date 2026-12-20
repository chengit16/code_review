'use client';

import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { operationsOverviewQuery } from '../api/queries';
import { OperationsAlertsTab } from './operations-alerts-tab';
import { OperationsMaintenanceTab } from './operations-maintenance-tab';
import {
  OperationsPerformanceTab,
  type PerformanceWindow,
} from './operations-performance-tab';
import { OperationsRuntimeTab } from './operations-runtime-tab';

type OperationsTab = 'runtime' | 'performance' | 'alerts' | 'maintenance';

const VALID_TABS = new Set<OperationsTab>([
  'runtime',
  'performance',
  'alerts',
  'maintenance',
]);

const TAB_QUERY_KEYS: Record<OperationsTab, string[]> = {
  runtime: ['overview', 'scheduler'],
  performance: ['performance'],
  alerts: ['alerts', 'notification-targets'],
  maintenance: [
    'overview',
    'maintenance-preview',
    'service-addresses',
    'deployment-summary',
    'reconciliation',
  ],
};

/** 运行监控的四个标签及当前视图刷新。 */
export function OperationsPanel() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const session = useWorkspaceSession();

  const rawTab = searchParams.get('tab') ?? 'runtime';
  const activeTab: OperationsTab = VALID_TABS.has(rawTab as OperationsTab)
    ? (rawTab as OperationsTab)
    : 'runtime';

  const rawWindow = searchParams.get('perf_window');
  const perfWindow: PerformanceWindow =
    rawWindow === '24h' || rawWindow === '30d' ? rawWindow : '7d';
  const alertsPage = Math.max(
    1,
    Math.floor(Number(searchParams.get('alerts_page'))) || 1,
  );

  const overviewEnabled =
    activeTab === 'runtime' || activeTab === 'maintenance';
  const overviewQuery = useQuery({
    ...operationsOverviewQuery(),
    enabled: overviewEnabled,
    refetchInterval: overviewEnabled ? 30_000 : false,
  });

  const isTabFetching =
    useIsFetching({
      predicate: (query) =>
        query.queryKey[0] === 'operations' &&
        TAB_QUERY_KEYS[activeTab].includes(String(query.queryKey[1] ?? '')),
    }) > 0;

  function updateParam(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set(key, value);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  function handleRefreshCurrentTab() {
    void queryClient.refetchQueries({
      type: 'active',
      predicate: (query) =>
        query.queryKey[0] === 'operations' &&
        TAB_QUERY_KEYS[activeTab].includes(String(query.queryKey[1] ?? '')),
    });
  }

  return (
    <Tabs onValueChange={(next) => updateParam('tab', next)} value={activeTab}>
      <div className="flex min-h-[70px] flex-wrap items-start justify-between gap-2 border-b border-border pb-5">
        <h1 className="text-2xl font-bold tracking-tight">运行监控</h1>

        <div className="flex items-center gap-2">
          <Button
            asChild
            className="h-10 rounded-md bg-surface"
            size="default"
            variant="outline"
          >
            <Link href="/config-history">配置历史</Link>
          </Button>
          <Button
            aria-label="刷新当前视图"
            className="size-10 rounded-md bg-surface"
            disabled={isTabFetching}
            onClick={handleRefreshCurrentTab}
            size="icon"
            variant="outline"
          >
            <RefreshCw
              className={`size-4 ${isTabFetching ? 'animate-spin' : ''}`}
            />
          </Button>
        </div>
      </div>

      <TabsList
        className="gap-x-3 [&>button]:h-9 [&>button]:px-0 [&>button]:py-0 [&>button]:text-xs"
        variant="underline"
      >
        <TabsTrigger variant="underline" value="runtime">
          运行与并发
        </TabsTrigger>
        <TabsTrigger variant="underline" value="performance">
          性能分析
        </TabsTrigger>
        <TabsTrigger variant="underline" value="alerts">
          告警与通知
        </TabsTrigger>
        <TabsTrigger variant="underline" value="maintenance">
          维护与审计
        </TabsTrigger>
      </TabsList>

      <TabsContent className="mt-4" value="runtime">
        <OperationsRuntimeTab
          active={activeTab === 'runtime'}
          canEdit={session.canEdit}
          data={overviewQuery.data}
          isPending={overviewQuery.isPending}
        />
      </TabsContent>

      <TabsContent className="mt-4" value="performance">
        <OperationsPerformanceTab
          active={activeTab === 'performance'}
          onWindowChange={(next) => updateParam('perf_window', next)}
          windowKey={perfWindow}
        />
      </TabsContent>

      <TabsContent className="mt-4" value="alerts">
        <OperationsAlertsTab
          active={activeTab === 'alerts'}
          canEdit={session.canEdit}
          onPageChange={(next) => updateParam('alerts_page', String(next))}
          page={alertsPage}
        />
      </TabsContent>

      <TabsContent className="mt-4" value="maintenance">
        <OperationsMaintenanceTab
          active={activeTab === 'maintenance'}
          canEdit={session.canEdit}
          data={overviewQuery.data}
        />
      </TabsContent>
    </Tabs>
  );
}
