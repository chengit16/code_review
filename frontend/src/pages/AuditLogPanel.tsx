/** @description 操作日志只读查询；支持按分类、操作人、结果、日期与关键词筛选，不记录请求体或凭据。 */
import { useQuery } from "@tanstack/react-query";
import { Button, DatePicker, Drawer, Grid, Input, Segmented, Select, Space, Tag } from "antd";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import { RefreshCw, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import type { AuditEntry, AuditPage } from "../api/types";
import { IconAction } from "../ui/IconAction";
import { ListTime } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { Pagination } from "../ui/Pagination";
import { QueryState } from "../ui/QueryState";

const CATEGORY_OPTIONS = [
  { value: "", label: "全部类型" },
  { value: "auth", label: "登录认证" },
  { value: "gate", label: "门禁操作" },
  { value: "feedback", label: "评审反馈" },
  { value: "review", label: "评审任务" },
  { value: "config", label: "系统配置" },
];

const OUTCOME_OPTIONS = [
  { value: "", label: "全部结果" },
  { value: "success", label: "成功" },
  { value: "failed", label: "失败" },
];

const CATEGORY_COLORS: Record<string, string> = {
  auth: "cyan",
  gate: "volcano",
  feedback: "green",
  review: "blue",
  config: "purple",
};

const ROLE_LABELS: Record<string, { label: string; color?: string }> = {
  admin: { label: "管理员", color: "blue" },
  reviewer: { label: "普通研发" },
  reader: { label: "只读" },
};

function toUtcBoundary(dateText: string, endOfDay: boolean): string {
  if (!dateText) return "";
  const parsed = dayjs(dateText, "YYYY-MM-DD", true);
  if (!parsed.isValid()) return "";
  const boundary = endOfDay ? parsed.endOf("day") : parsed.startOf("day");
  return boundary.toDate().toISOString().slice(0, 19).replace("T", " ");
}

function formatOutcome(outcome: string): { label: string; color: string; title?: string } {
  if (outcome === "success") return { label: "成功", color: "success" };
  if (outcome === "http_401") return { label: "认证失败", color: "error", title: "HTTP 401" };
  if (outcome === "http_403") return { label: "无权限", color: "warning", title: "HTTP 403" };
  if (outcome === "http_404") return { label: "对象不存在", color: "warning", title: "HTTP 404" };
  if (outcome === "http_409") return { label: "状态冲突", color: "warning", title: "HTTP 409" };
  if (outcome === "http_422") return { label: "参数无效", color: "warning", title: "HTTP 422" };
  if (outcome.startsWith("http_5")) {
    return { label: "服务异常", color: "error", title: `HTTP ${outcome.slice(5)}` };
  }
  if (outcome.startsWith("http_")) {
    return { label: `失败 (${outcome.slice(5)})`, color: "error", title: `HTTP ${outcome.slice(5)}` };
  }
  return { label: outcome || "失败", color: "error", title: outcome || undefined };
}

/** 隐藏维护视图不轮询；审计不可在列表修改，权限校验始终由服务端执行。 */
export function AuditLogPanel({ token, active = true }: {
  /** 内存会话。 */ token: string;
  /** 当前分区可见时读取。 */ active?: boolean;
  /** 保留接口兼容；独立页与嵌入面板均采用紧凑工具栏展示总条数。 */ embedded?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("audit_page")) || 1);
  const pageSize = [25, 50, 100].includes(Number(params.get("audit_page_size"))) ? Number(params.get("audit_page_size")) : 25;
  const q = params.get("audit_q") ?? "";
  const actor = params.get("audit_actor") ?? "";
  const category = params.get("audit_category") ?? "";
  const outcome = params.get("audit_outcome") ?? "";
  const fromDate = params.get("audit_from") ?? "";
  const toDate = params.get("audit_to") ?? "";
  const [searchDraft, setSearchDraft] = useState(q);

  useEffect(() => { setSearchDraft(q); }, [q]);

  const since = toUtcBoundary(fromDate, false);
  const until = toUtcBoundary(toDate, true);

  const query = useQuery({
    queryKey: ["audit-logs", page, pageSize, q, actor, category, outcome, since, until],
    enabled: active,
    queryFn: ({ signal }) => {
      const search = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
      if (q) search.set("q", q);
      if (actor) search.set("actor", actor);
      if (category) search.set("category", category);
      if (outcome) search.set("outcome", outcome);
      if (since) search.set("since", since);
      if (until) search.set("until", until);
      return apiRequest<AuditPage>(token, `/api/audit-logs?${search}`, { signal });
    },
    refetchInterval: active ? 15000 : false,
  });

  function updateMany(patch: Record<string, string>, resetPage = true) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(`audit_${key}`, value);
      else next.delete(`audit_${key}`);
    }
    if (resetPage) next.delete("audit_page");
    setParams(next);
  }

  function resetFilters() {
    setSearchDraft("");
    updateMany({ q: "", actor: "", category: "", outcome: "", from: "", to: "" });
  }

  const hasFilters = Boolean(q || actor || category || outcome || fromDate || toDate);
  const rangeValue: [Dayjs | null, Dayjs | null] | null = fromDate || toDate
    ? [fromDate ? dayjs(fromDate, "YYYY-MM-DD") : null, toDate ? dayjs(toDate, "YYYY-MM-DD") : null]
    : null;
  const actorOptions = Array.from(new Set([...(query.data?.actors ?? []), ...(actor ? [actor] : [])]))
    .map((name) => ({ value: name, label: name }));
  const totalText = query.error
    ? "共 — 条"
    : query.data?.total !== undefined
      ? `共 ${query.data.total.toLocaleString("zh-CN")} 条`
      : "共 — 条";

  const wide = Grid.useBreakpoint().xl;
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = query.data?.items.find((entry) => entry.id === selectedId);
  const evidence = selected && <dl className="audit-evidence">
    <div><dt>对象</dt><dd>{renderObject(selected)}</dd></div>
    <div><dt>操作人</dt><dd>{selected.actor_name || "匿名"}{selected.client_ip && <small className="list-secondary">{selected.client_ip}</small>}</dd></div>
    <div><dt>时间</dt><dd><ListTime value={selected.created_at} /></dd></div>
    <div><dt>请求</dt><dd><code>{selected.action}</code></dd></div>
    <div><dt>结果</dt><dd><Tag color={formatOutcome(selected.outcome).color}>{formatOutcome(selected.outcome).label}</Tag></dd></div>
  </dl>;

  function renderObject(entry: AuditEntry, compact = false) {
    const typeLabel = entry.object_type_label !== undefined ? entry.object_type_label : entry.object_type;
    const objectText = typeLabel
      ? (entry.object_id !== null ? `${typeLabel} #${entry.object_id}` : typeLabel)
      : "";
    const summary = entry.summary?.trim() || "";
    if (!objectText && !summary) {
      return <span style={{ color: "var(--color-muted, #8c8c8c)" }}>—</span>;
    }
    if (!objectText) {
      return <span className={compact ? "audit-object-summary" : undefined}>{summary}</span>;
    }
    return (
      <div className="audit-object">
        {entry.target_path
          ? <Link to={entry.target_path} style={{ fontWeight: 500 }}>{objectText}</Link>
          : <span>{objectText}</span>}
        {summary && (
          <span className={compact ? "audit-object-summary list-secondary" : "list-secondary"}>{summary}</span>
        )}
      </div>
    );
  }

  return (
    <section className="section list-surface">
      <div className="audit-toolbar">
        <div className="audit-toolbar-filters">
          <Select
            aria-label="操作类型"
            value={category}
            onChange={(value) => updateMany({ category: value ?? "" })}
            options={CATEGORY_OPTIONS}
            style={{ width: 118 }}
          />
          <Select
            aria-label="操作人"
            showSearch
            allowClear
            placeholder="全部操作人"
            value={actor || undefined}
            onChange={(value) => updateMany({ actor: value ?? "" })}
            options={actorOptions}
            style={{ width: 140 }}
          />
          <DatePicker.RangePicker
            aria-label="操作日期"
            className="audit-date-range"
            allowClear
            value={rangeValue}
            placeholder={["开始日期", "结束日期"]}
            onChange={(dates) => {
              updateMany({
                from: dates?.[0] ? dates[0].format("YYYY-MM-DD") : "",
                to: dates?.[1] ? dates[1].format("YYYY-MM-DD") : "",
              });
            }}
          />
          <Input.Search
            aria-label="搜索操作日志"
            allowClear
            value={searchDraft}
            onChange={(event) => {
              const val = event.target.value;
              setSearchDraft(val);
              if (!val && q) updateMany({ q: "" });
            }}
            onSearch={(value) => updateMany({ q: value.trim() })}
            placeholder="搜索操作人、动作或 IP"
            style={{ width: 268 }}
          />
        </div>
        <div className="audit-toolbar-actions">
          <span className="audit-total-count">{totalText}</span>
          {hasFilters && (
            <Button icon={<RotateCcw size={14} />} onClick={resetFilters}>
              重置
            </Button>
          )}
          <IconAction
            label="刷新日志"
            icon={<RefreshCw size={14} />}
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          />
        </div>
      </div>
      <Segmented className="audit-outcome-filter" aria-label="操作结果" value={outcome}
        onChange={(value) => { setSelectedId(null); updateMany({ outcome: value }); }}
        options={OUTCOME_OPTIONS} />
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />
      <div className={wide && selected ? "review-split audit-split" : undefined}><div className="review-records">
      <ListTable
        className="audit-record-table"
        size="small"
        tableLayout="fixed"
        onOpenRow={(entry) => setSelectedId(entry.id)}
        rowLabel={(entry) => `查看日志 ${entry.id}`}
        rowClassName={(entry) => entry.id === selected?.id ? "review-selected-row" : ""}
        rowKey="id"
        dataSource={query.data?.items ?? []}
        loading={query.isFetching}
        pagination={false}
        scroll={{ x: wide && selected ? 470 : 570 }}
        locale={{ emptyText: query.error ? "无法读取操作日志" : "暂无匹配记录" }}
        columns={[
          {
            title: "时间",
            key: "time",
            width: wide && selected ? 124 : "17%",
            render: (_, entry) => <ListTime value={entry.created_at} />,
          },
          {
            title: "操作人",
            key: "actor",
            width: wide && selected ? 102 : "20%",
            render: (_, entry) => {
              const roleMeta = entry.actor_role ? ROLE_LABELS[entry.actor_role] : undefined;
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <Space size={6} wrap>
                    <span style={{ fontWeight: 500 }}>{entry.actor_name || "匿名"}</span>
                    {roleMeta && <Tag color={roleMeta.color} style={{ marginInlineEnd: 0 }}>{roleMeta.label}</Tag>}
                  </Space>
                  {(!wide || !selected) && entry.client_ip && <small className="list-secondary">{entry.client_ip}</small>}
                </div>
              );
            },
          },
          {
            title: "操作",
            key: "action",
            width: wide && selected ? 100 : "19%",
            render: (_, entry) => entry.action_label && entry.action_label !== entry.action
              ? <span>{entry.action_label}</span>
              : <Tag color={CATEGORY_COLORS[entry.category ?? ""] ?? "default"}>{entry.category_label || "管理操作"}</Tag>,
          },
          {
            title: "结果",
            key: "outcome",
            width: wide && selected ? 78 : "12%",
            render: (_, entry) => {
              const badge = formatOutcome(entry.outcome);
              return (
                <Tag color={badge.color} title={badge.title} style={{ marginInlineEnd: 0 }}>
                  {badge.label}
                </Tag>
              );
            },
          },
          {
            title: "对象",
            key: "object",
            width: wide && selected ? undefined : "32%",
            render: (_, entry) => renderObject(entry, true),
          },
        ]}
      />
      <Pagination
        label="操作日志分页"
        total={query.error ? undefined : query.data?.total}
        page={page}
        pageSize={pageSize}
        disabled={query.isFetching || !!query.error}
        onPage={(value) => updateMany({ page: String(value) }, false)}
        onPageSize={(value) => updateMany({ page_size: String(value) })}
      />
      </div>
      {wide && selected && <section className="review-evidence"><div className="section-head"><h2>日志 #{selected.id}</h2><IconAction label="关闭" hint="关闭日志详情" type="text" size="small" icon={<X size={16} />} onClick={() => setSelectedId(null)} /></div>{evidence}</section>}
      {!wide && <Drawer title={`日志 #${selected?.id ?? ""}`} size="min(378px, 100vw)" open={Boolean(selected)} onClose={() => setSelectedId(null)} destroyOnHidden>{evidence}</Drawer>}
      </div>
    </section>
  );
}
