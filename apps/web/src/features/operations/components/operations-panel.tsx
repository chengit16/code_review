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

/** 运行监控 4 标签面板：1:1 对齐 8781 运行与并发、性能分析、告警与通知、维护与审计。 */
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList className="flex-wrap">
          <TabsTrigger value="runtime">运行与并发</TabsTrigger>
          <TabsTrigger value="performance">性能分析</TabsTrigger>
          <TabsTrigger value="alerts">告警与通知</TabsTrigger>
          <TabsTrigger value="maintenance">维护与审计</TabsTrigger>
        </TabsList>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/config-history">配置历史</Link>
          </Button>
          <Button
            disabled={isTabFetching}
            onClick={handleRefreshCurrentTab}
            size="sm"
            variant="outline"
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${isTabFetching ? 'animate-spin' : ''}`}
            />
            刷新
          </Button>
        </div>
      </div>

      <TabsContent className="pt-3" value="runtime">
        <OperationsRuntimeTab
          active={activeTab === 'runtime'}
          canEdit={session.canEdit}
          data={overviewQuery.data}
          isPending={overviewQuery.isPending}
        />
      </TabsContent>

      <TabsContent className="pt-3" value="performance">
        <OperationsPerformanceTab
          active={activeTab === 'performance'}
          onWindowChange={(next) => updateParam('perf_window', next)}
          windowKey={perfWindow}
        />
      </TabsContent>

      <TabsContent className="pt-3" value="alerts">
        <OperationsAlertsTab
          active={activeTab === 'alerts'}
          canEdit={session.canEdit}
          onPageChange={(next) => updateParam('alerts_page', String(next))}
          page={alertsPage}
        />
      </TabsContent>

      <TabsContent className="pt-3" value="maintenance">
        <OperationsMaintenanceTab
          active={activeTab === 'maintenance'}
          canEdit={session.canEdit}
          data={overviewQuery.data}
        />
      </TabsContent>
    </Tabs>
  );
}
