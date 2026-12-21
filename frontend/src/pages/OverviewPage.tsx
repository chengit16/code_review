/** @description 概览只读编排；健康与运行数据独立容错，不执行恢复或问题处置。 */
import { useQuery } from "@tanstack/react-query";
import { Button, Card, Segmented, Tag } from "antd";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { getEffectiveness } from "../api/effectiveness";
import { getOverview } from "../api/overview";
import type { Health, ModelConfiguration, Repository } from "../api/types";
import { IconAction } from "../ui/IconAction";
import { ListSelect } from "../ui/ListControls";
import { PageHeader } from "../ui/PageHeader";
import { QueryState } from "../ui/QueryState";
import { RouteButton } from "../ui/RouteButton";
import { Status } from "../ui/Status";

import { ReviewEffectivenessSection } from "./ReviewEffectivenessSection";
import { ReadStatus } from "./overview/ReadStatus";
import { QualitySamples } from "./overview/QualitySamples";
import { RuntimeSummary } from "./overview/RuntimeSummary";

/** 手动刷新聚合实际结果；后台轮询不反复播报或移动焦点。 */
export function OverviewPage({ token, canEdit = false }: {
  /** 内存会话。 */ token: string;
  /** 只控制管理导航，服务端仍负责授权。 */ canEdit?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const repositoryId = params.get("repository_id") ?? "";
  const days = [7, 30, 90].includes(Number(params.get("days"))) ? Number(params.get("days")) : 7;
  const isSamplesOpen = params.get("sample_open") === "1";
  const samplesTrigger = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const trigger = samplesTrigger.current;
    if (isSamplesOpen || !trigger) return;
    const frame = requestAnimationFrame(() => {
      samplesTrigger.current = null;
      trigger.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isSamplesOpen]);
  function handleOpenSamples(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      samplesTrigger.current = event.currentTarget;
    }
  }
  const query = new URLSearchParams({ days: String(days), dashboard: "true" });
  if (repositoryId) query.set("repository_id", repositoryId);
  // 项目与时间进入查询键，切换时不把旧范围的数据冒充新范围。
  const metrics = useQuery({ queryKey: ["review-effectiveness", query.toString()],
    queryFn: ({ signal }) => getEffectiveness(token, query.toString(), signal), refetchInterval: 30000 });
  const repositories = useQuery({ queryKey: ["repositories"],
    queryFn: ({ signal }) => apiRequest<Repository[]>(token, "/api/repositories", { signal }) });
  const needsOnboarding = canEdit && repositories.isSuccess && repositories.data.length === 0;
  const models = useQuery({
    queryKey: ["model-profiles"],
    enabled: needsOnboarding,
    queryFn: ({ signal }) => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles", { signal }),
  });
  const hasReadyModel = Array.isArray(models.data) && models.data.some((item) => item.enabled && item.model && item.has_api_key);
  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    for (const name of [...next.keys()]) if (name.startsWith("sample_") || name.startsWith("failure_")) next.delete(name);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  }
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState("");
  const refreshLock = useRef(false);
  const health = useQuery({ queryKey: ["health"], queryFn: ({ signal }) => apiRequest<Health>(token, "/api/health", { signal }), refetchInterval: 10000 });
  const overview = useQuery({ queryKey: ["overview"], queryFn: ({ signal }) => getOverview(token, signal),
    refetchInterval: (query) => (query.state.data?.activity?.total ?? (query.state.data?.summary.running ?? 0) + (query.state.data?.summary.queued ?? 0)) > 0 ? 5000 : 30000 });
  async function handleRefresh() {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    setMessage("");
    // 每份结果分别判断，失败保留缓存；不能用最新成功资源掩盖其他失败。
    try {
      const results = await Promise.allSettled([
        health.refetch({ cancelRefetch: false, throwOnError: true }),
        overview.refetch({ cancelRefetch: false, throwOnError: true }),
        metrics.refetch({ cancelRefetch: false, throwOnError: true }),
      ]);
      setMessage(results.some((result) => result.status === "rejected") ? "部分读取失败，请查看各区提示；已成功的数据仍保留。" : "概览读取完成");
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  }
  const confirmedWorker = !health.isError && health.data?.worker;
  const data = overview.data;
  return <div className="page overview-page"><PageHeader title="项目总览" actions={
    <section className="overview-header-actions" aria-label="总览筛选">
      <ListSelect className="overview-project-select" label="项目" value={repositoryId || "all"} disabled={refreshing} onValueChange={(value) => updateFilter("repository_id", value === "all" ? "" : value)} options={[{ value: "all", label: "全部项目" }, ...(repositories.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))]} />
      <Segmented aria-label="统计时间" value={String(days)} disabled={refreshing} onChange={(value) => updateFilter("days", String(value))} options={[{ value: "7", label: "近 7 天" }, { value: "30", label: "近 30 天" }, { value: "90", label: "近 90 天" }]} />
      <IconAction label="刷新概览" icon={<RefreshCw size={16} />} loading={refreshing} disabled={refreshing} onClick={() => void handleRefresh()} />
    </section>
  } />
    {needsOnboarding && <Card size="small" className="overview-onboarding-card" title="3 步完成首次接入">
      <div className="overview-onboarding-steps">
        <div className="overview-onboarding-step">
          <div className="overview-onboarding-step-head">
            <span className="repository-step-badge">1</span>
            <strong>配置评审模型</strong>
            <Tag color={hasReadyModel ? "success" : "default"}>{hasReadyModel ? "已就绪" : "待配置"}</Tag>
          </div>
          <p>添加百炼、OpenAI 或 Anthropic API Key，首个完整模型保存后自动设为全局默认。</p>
          <RouteButton to="/settings?tab=model">{hasReadyModel ? "管理模型" : "去配置模型"}</RouteButton>
        </div>
        <div className="overview-onboarding-step">
          <div className="overview-onboarding-step-head">
            <span className="repository-step-badge">2</span>
            <strong>接入 GitLab 仓库</strong>
            <Tag>待完成</Tag>
          </div>
          <p>填写仓库地址与 GitLab Token，自动识别分支并默认开启合并前 MR 评审。</p>
          <RouteButton to="/repositories">添加第一个仓库</RouteButton>
        </div>
        <div className="overview-onboarding-step">
          <div className="overview-onboarding-step-head">
            <span className="repository-step-badge is-muted">3</span>
            <strong>配置 Webhook 并试跑</strong>
            <Tag>待验证</Tag>
          </div>
          <p>将回调地址与 Secret 填入 GitLab Webhook，提交或更新 MR 后在「评审任务」查看结果。</p>
          <RouteButton to="/jobs">查看评审任务</RouteButton>
        </div>
      </div>
    </Card>}
    <p className="overview-manual-result" role="status">{message}</p>
    <RuntimeSummary
      data={data}
      tone={confirmedWorker === "stopped" ? "warning" : "default"}
      workerStatus={<span className="overview-worker-inline">
        {confirmedWorker === "stopped" && <AlertTriangle size={15} className="overview-runtime-warn-icon" aria-hidden="true" />}
        <span className="overview-scope-text">全平台 ·</span> Worker {health.isLoading ? "正在检测" : <Status value={confirmedWorker || "unknown"} />}
        {confirmedWorker === "stopped" && !canEdit && <small> · 请联系管理员检查</small>}
      </span>}
      monitorAction={confirmedWorker === "stopped" && canEdit ? <Link className="overview-monitor-link" to="/operations?tab=runtime">查看运行监控<span aria-hidden="true"> →</span></Link> : undefined}
    />
    {health.isError ? <div className="overview-notice" role="alert">暂时无法确认 Worker 当前状态；{health.data ? <>上次检测：{health.data.worker === "running" ? "运行中" : "未运行"}。<ReadStatus label="健康" updatedAt={health.dataUpdatedAt} fetching={health.isFetching} /></> : "尚无成功检测记录。"}<Button onClick={() => void health.refetch()}>重新检测</Button></div> : null}
    {overview.isError && data && <p role="alert">运行数据刷新失败，当前显示上次成功读取的数据。<ReadStatus label="运行数据" updatedAt={overview.dataUpdatedAt} fetching={overview.isFetching} /><Button onClick={() => void overview.refetch()}>重新读取</Button></p>}
    <QueryState loading={overview.isLoading} error={!data ? overview.error : null} onRetry={() => void overview.refetch()} />
    {repositories.isError && <p role="alert">项目选项读取失败，当前 URL 范围仍保留。<Button onClick={() => void repositories.refetch()}>重读项目选项</Button></p>}
    <QueryState loading={metrics.isLoading} error={!metrics.data ? metrics.error : null} onRetry={() => void metrics.refetch()} />
    {metrics.isError && metrics.data && <p role="alert">项目统计刷新失败，当前显示上次成功读取的数据。<ReadStatus label="项目统计" updatedAt={metrics.dataUpdatedAt} fetching={metrics.isFetching} /><Button onClick={() => void metrics.refetch()}>重新读取统计</Button></p>}
    {metrics.data ? <ReviewEffectivenessSection data={metrics.data} days={days} repositoryId={repositoryId} onOpenSamples={handleOpenSamples} token={token} />
      : <Link className="overview-tasks-link" to={repositoryId ? `/jobs?repository_id=${encodeURIComponent(repositoryId)}` : "/jobs"}>查看评审任务</Link>}
    <QualitySamples token={token} days={days} repositoryId={repositoryId} repositories={repositories.data} categories={metrics.data?.quality?.categories} />
  </div>;
}
