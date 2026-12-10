/** @description 近七天评审耗时与费用聚合表；默认过滤无耗时样本且无 Token 消耗的无效行，金额按两位小数展示。 */
import { Button, Card, Collapse, Select, Space } from "antd";
import type { TableColumnsType } from "antd";
import { RotateCcw } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import type { PerformanceGroup } from "../api/reviewExecution";
import { ListTable as Table } from "../ui/ListTable";
import { Status } from "../ui/Status";

import { secondsText } from "./JobExecution";

function quantiles(p50: number | null, p95: number | null, samples: number) {
  if (!samples) return <span className="operations-caption">—</span>;
  return <>{`${secondsText(p50)} / ${secondsText(p95)}`}<small className="operations-table-note">{samples} 个样本</small></>;
}

function formatCompactCost(item: { currency: "CNY" | "USD"; total: string }): string {
  const amount = Number(item.total);
  if (!Number.isFinite(amount)) return "—";
  const symbol = item.currency === "CNY" ? "¥" : "$";
  if (amount > 0 && amount < 0.01) return `<${symbol}0.01`;
  return `${symbol}${amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactCostList(costs: Array<{ currency: "CNY" | "USD"; total: string }> | null | undefined): string {
  if (!costs?.length) return "";
  return costs.map(formatCompactCost).join(" + ");
}

function summarizeCosts(groups: PerformanceGroup[]): Array<{ currency: "CNY" | "USD"; total: string }> {
  const totals = new Map<"CNY" | "USD", number>();
  for (const group of groups) {
    for (const item of group.known_costs ?? []) {
      const value = Number(item.total);
      if (Number.isFinite(value)) {
        totals.set(item.currency, (totals.get(item.currency) ?? 0) + value);
      }
    }
  }
  return [...totals.entries()].map(([currency, total]) => ({ currency, total: total.toFixed(6) }));
}

function repositoryLabel(id: number, names: Map<number, string>) {
  return names.get(id) ?? `项目 #${id}`;
}

/** 筛选只作用于服务端已有聚合；默认仅保留有有效执行样本或已知 Token 消耗的分组。 */
export function ReviewPerformance({ groups = [], repositories = [] }: {
  /** 近七天按项目、有效结论和原始 Git 文件数分组。 */ groups?: PerformanceGroup[];
  /** 已接入项目列表，用于在表格与筛选中显示真实仓库名称。 */ repositories?: Array<{ id: number; name: string }>;
}) {
  const names = new Map(repositories.map((item) => [item.id, item.name]));
  const effectiveGroups = groups.filter((group) => group.execution_samples > 0 || group.known_tokens > 0);
  const columns: TableColumnsType<PerformanceGroup> = [
    { title: "项目", dataIndex: "repository_id", render: (id: number) => repositoryLabel(id, names) },
    { title: "有效结论", dataIndex: "status", render: (status: string) => <Status value={status} /> },
    { title: "改动规模", dataIndex: "size_bucket", render: (bucket: string) => bucket === "unknown" ? "规模未知" : `${bucket} 文件` },
    { title: "任务", dataIndex: "count", width: 80 },
    { title: "成功执行 P50 / P95", render: (_, group) => quantiles(group.execution_p50_seconds, group.execution_p95_seconds, group.execution_samples) },
    { title: "首次排队 P50 / P95", render: (_, group) => quantiles(group.queue_p50_seconds, group.queue_p95_seconds, group.queue_samples) },
    {
      title: "Token / 估算费用",
      render: (_, group) => {
        const costText = formatCompactCostList(group.known_costs);
        const exactTitle = group.known_costs?.map((c) => `${c.currency === "CNY" ? "¥" : "$"}${c.total}`).join(" + ");
        return <>
          <span>{group.known_tokens > 0 ? `${group.known_tokens.toLocaleString("zh-CN")} Token` : "—"}</span>
          <small className="operations-table-note" title={exactTitle || undefined}>
            {costText || (group.unknown_usage_count > 0 ? `含 ${group.unknown_usage_count} 条未计价` : "未配置单价")}
          </small>
        </>;
      },
    },
  ];
  const [params, setParams] = useSearchParams();
  const repository = params.get("performance_repository") ?? undefined;
  const status = params.get("performance_status") ?? undefined;
  const size = params.get("performance_size") ?? undefined;
  const page = Math.max(1, Number(params.get("performance_page")) || 1);
  const setPage = (value: number) => { const next = new URLSearchParams(params); next.set("performance_page", String(value)); setParams(next); };
  const setFilter = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    next.delete("performance_page"); setParams(next);
  };
  const filtered = effectiveGroups.filter((group) => (!repository || String(group.repository_id) === repository) && (!status || group.status === status) && (!size || group.size_bucket === size));
  const hasFilters = Boolean(repository || status || size);
  const totalTasks = filtered.reduce((sum, item) => sum + item.count, 0);
  const totalTokens = filtered.reduce((sum, item) => sum + item.known_tokens, 0);
  const totalCosts = summarizeCosts(filtered);
  const totalCostText = formatCompactCostList(totalCosts);
  function resetFilters() {
    const next = new URLSearchParams(params);
    next.delete("performance_repository");
    next.delete("performance_status");
    next.delete("performance_size");
    next.delete("performance_page");
    setParams(next);
  }
  return <section className="operations-performance">
    <Card title="近 7 天评审耗时与费用" className="operations-performance-card" extra={
      <Space size={10}>
        <span className="operations-caption">{hasFilters ? `筛选命中 ${filtered.length} / ${effectiveGroups.length} 个分组` : `共 ${effectiveGroups.length} 个分组`}</span>
        {hasFilters && <Button size="small" icon={<RotateCcw size={13} />} onClick={resetFilters}>重置筛选</Button>}
      </Space>
    }>
      <div className="operations-performance-filters">
        <Select aria-label="项目筛选" placeholder="全部项目" allowClear value={repository} options={[...new Set(effectiveGroups.map((group) => group.repository_id))].sort((a, b) => a - b).map((id) => ({ value: String(id), label: repositoryLabel(id, names) }))} onChange={(value) => setFilter("performance_repository", value)} />
        <Select aria-label="结论筛选" placeholder="全部结论" allowClear value={status} options={[...new Set(effectiveGroups.map((group) => group.status))].map((value) => ({ value, label: <Status value={value} /> }))} onChange={(value) => setFilter("performance_status", value)} />
        <Select aria-label="规模筛选" placeholder="全部规模" allowClear value={size} options={[...new Set(effectiveGroups.map((group) => group.size_bucket))].map((value) => ({ value, label: value === "unknown" ? "规模未知" : `${value} 文件` }))} onChange={(value) => setFilter("performance_size", value)} />
      </div>
      {filtered.length > 0 && <div className="operations-cost-ribbon" aria-label="当前筛选用量与费用汇总">
        <span>任务合计 <strong>{totalTasks}</strong> 次</span>
        <span>已知 Token <strong>{totalTokens.toLocaleString("zh-CN")}</strong></span>
        <span>估算费用 <strong>{totalCostText || "未配置单价"}</strong></span>
      </div>}
      <Table<PerformanceGroup> rowKey={(group) => `${group.repository_id}-${group.status}-${group.size_bucket}`} columns={columns} dataSource={filtered} size="small" scroll={{ x: 920 }}
        locale={{ emptyText: effectiveGroups.length ? "没有符合筛选的分组" : "近七天暂无有效样本" }}
        pagination={{ current: Math.min(page, Math.max(1, Math.ceil(filtered.length / 10))), pageSize: 10, showSizeChanger: false, onChange: setPage, showTotal: (total) => `${total} 个分组` }}
        expandable={{ expandedRowRender: (group) => <div className="operations-performance-detail">
          <span>超时 {group.timeout_count} / {group.count}（{(group.timeout_rate * 100).toFixed(1)}%）</span>
          <span>整批重试 {group.retry_count} 次</span><span>已知 Token 下限 {group.known_tokens.toLocaleString("zh-CN")}</span>
          {group.unknown_usage_count > 0 && <span>未记录用量 {group.unknown_usage_count} 个</span>}
        </div> }} />
      <div className="operations-card-footnote">
        <Collapse ghost size="small" items={[{ key: "method", label: "统计口径", children: <p className="operations-caption">已自动隐藏无执行样本且无 Token 消耗的取消/在途分组；执行分位数仅统计完整记录的初审成功任务（不含补审、跳过）；金额保留两位小数展示。</p> }]} />
      </div>
    </Card>
  </section>;
}
