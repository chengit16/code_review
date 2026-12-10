/** @description 管理员运行工作台；URL 定位四个视图，保留已访问表单，仅激活当前视图查询。 */
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Space, Tabs } from "antd";
import { RefreshCw } from "lucide-react";
import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import type { Repository } from "../api/types";
import { PageHeader } from "../ui/PageHeader";
import { RouteButton } from "../ui/RouteButton";
import { QueryState } from "../ui/QueryState";
import { OperationsRuntime } from "./operations/OperationsRuntime";
import type { OperationsSnapshot } from "./operations/types";

// 表格和维护弹窗按分区加载，默认运行页不提前下载次要区域的实现。
const AlertsPanel = lazy(() => import("./AlertsPanel").then((module) => ({ default: module.AlertsPanel })));
const ReviewPerformance = lazy(() => import("./ReviewPerformance").then((module) => ({ default: module.ReviewPerformance })));
const OperationsMaintenance = lazy(() => import("./operations/OperationsMaintenance").then((module) => ({ default: module.OperationsMaintenance })));

const views = ["runtime", "performance", "alerts", "maintenance"] as const;
type View = typeof views[number];
const queryKeys: Record<View, string[]> = {
  runtime: ["operations", "worker-scheduler-config"], performance: ["operations"],
  alerts: ["alerts", "notification-targets"],
  maintenance: ["operations", "maintenance-preview", "service-addresses", "deployment-summary", "reconciliation", "audit-logs"],
};

/** 保留同页草稿和浏览器历史，不将保存配置等同 Worker 应用或评审成功。 */
export function OperationsPage({ token }: { /** 内存管理会话，服务端仍负责授权。 */ token: string }) {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const active: View = views.find((view) => view === requested) ?? "runtime";
  const client = useQueryClient();
  const currentQueries = (key: readonly unknown[]) => queryKeys[active].includes(String(key[0]));
  const fetching = useIsFetching({ predicate: (query) => currentQueries(query.queryKey) }) > 0;
  // 隐藏视图不轮询；已访问面板由 Tabs 保留，不能用卸载表单来节省查询。
  const metrics = useQuery({ queryKey: ["operations"], enabled: active !== "alerts",
    queryFn: ({ signal }) => apiRequest<OperationsSnapshot>(token, "/api/operations", { signal }), refetchInterval: active === "alerts" ? false : 30000 });
  const repositories = useQuery({ queryKey: ["repositories"], enabled: active === "performance",
    queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const state = <QueryState loading={metrics.isLoading} error={metrics.error} onRetry={() => void metrics.refetch()} />;
  return <div className="page operations-page">
    <PageHeader title="运行监控" actions={
      <Space size="small">
        <RouteButton to="/config-history">配置历史</RouteButton>
        <Button icon={<RefreshCw size={16} />} loading={fetching} onClick={() => void client.refetchQueries({ type: "active", predicate: (query) => currentQueries(query.queryKey) })}>刷新</Button>
      </Space>
    } />
    <Tabs size="small" tabBarGutter={12} activeKey={active} destroyOnHidden={false} onChange={(key) => { const next = new URLSearchParams(params); next.set("tab", key); setParams(next); }} items={[
      { key: "runtime", label: "运行与并发", children: <>{state}<OperationsRuntime data={metrics.data} token={token} active={active === "runtime"} /></> },
      { key: "performance", label: "耗时与费用", children: <>{state}{metrics.data && <Suspense fallback={<QueryState loading error={null} />}><ReviewPerformance groups={metrics.data.performance_7d} repositories={repositories.data ?? []} /></Suspense>}</> },
      { key: "alerts", label: "告警与通知", children: <Suspense fallback={<QueryState loading error={null} />}><AlertsPanel token={token} active={active === "alerts"} /></Suspense> },
      { key: "maintenance", label: "维护与审计", children: <>{state}<Suspense fallback={<QueryState loading error={null} />}><OperationsMaintenance token={token} data={metrics.data} active={active === "maintenance"} /></Suspense></> },
    ]} />
  </div>;
}
