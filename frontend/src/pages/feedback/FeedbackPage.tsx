/**
 * @description 「优化反馈」主页面：全员提单、进度追踪与管理员审核入口。
 *
 * 负责 URL 筛选同步、列表查询、提交弹窗与详情抽屉编排；
 * canAdmin 仅控制管理操作展示，服务端负责实际鉴权。
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Tag } from "antd";
import type { TableColumnsType } from "antd";
import { ClipboardCheck, ExternalLink, Eye, Paperclip, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { fetchFeedbackList, fetchFeedbackTargets, type FeedbackIssue } from "../../api/feedback";
import { IconAction } from "../../ui/IconAction";
import { ListSearch, ListSelect, ListStatusNav, ListTime, ListToolbar } from "../../ui/ListControls";
import { ListTable } from "../../ui/ListTable";
import { PageHeader } from "../../ui/PageHeader";
import { Pagination } from "../../ui/Pagination";
import { QueryState } from "../../ui/QueryState";
import "../../styles/feedback.css";

import { FeedbackDetailDrawer } from "./FeedbackDetailDrawer";
import { FeedbackSubmitModal } from "./FeedbackSubmitModal";
import {
  KIND_COLORS,
  KIND_LABELS,
  KIND_OPTIONS,
  MODULE_OPTIONS,
  PRIORITY_COLORS,
  PRIORITY_OPTIONS,
  STATUS_COLORS,
  STATUS_LABELS,
  STATUS_STEP_INDEX,
} from "./constants";

/** 优化反馈页面参数。 */
export interface FeedbackPageProps {
  /** 会话或管理令牌。 */
  token: string;
  /** 是否拥有管理员界面权限；服务端仍做最终授权。 */
  canAdmin: boolean;
}

function MiniProgress({ issue }: { issue: FeedbackIssue }) {
  const rank = STATUS_STEP_INDEX[issue.status];
  const segments = [1, 2, 3, 4, 5].map((index) => {
    let cls = "";
    if (issue.status === "rejected") {
      if (index === 1) cls = "is-done";
      else if (index === 2) cls = "is-rejected";
    } else if (issue.status === "resolved") {
      cls = "is-green";
    } else if (index < rank) {
      cls = "is-done";
    } else if (index === rank) {
      cls = issue.status === "analyzing"
        ? "is-purple"
        : issue.status === "verifying"
          ? "is-cyan"
          : "is-active";
    }
    return <span key={index} className={`feedback-mini-seg ${cls}`} />;
  });

  return (
    <div className="feedback-mini-progress">
      <div><Tag color={STATUS_COLORS[issue.status]}>{STATUS_LABELS[issue.status]}</Tag></div>
      <div className="feedback-mini-bars" aria-hidden="true">{segments}</div>
      <div className="feedback-mini-note" title={issue.progress_summary}>{issue.progress_summary}</div>
    </div>
  );
}

/** 展示全部优化反馈及实时研发进度，支持图文提交与管理员审核。 */
export function FeedbackPage({ token, canAdmin }: FeedbackPageProps) {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [submitOpen, setSubmitOpen] = useState(false);

  const status = params.get("status") ?? "all";
  const targetFilter = params.get("target") ?? "";
  const priority = params.get("priority") ?? "";
  const kind = params.get("kind") ?? "";
  const module = params.get("module") ?? "";
  const q = params.get("q") ?? "";
  const mine = params.get("mine") === "1";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.max(10, Math.min(100, Number(params.get("page_size")) || 20));
  const selectedId = Number(params.get("issue")) || null;

  const targetScope = targetFilter === "platform"
    ? "platform"
    : targetFilter.startsWith("repo:")
      ? "repository"
      : undefined;
  const repositoryId = targetFilter.startsWith("repo:") ? Number(targetFilter.slice(5)) : undefined;

  const targetsQuery = useQuery({
    queryKey: ["feedback-targets"],
    queryFn: ({ signal }) => fetchFeedbackTargets(token, signal),
    staleTime: 10000,
  });
  const availableTargets = targetsQuery.data ?? [];
  const showTargetSelector = availableTargets.length > 0 || Boolean(targetFilter);

  const listQuery = useQuery({
    queryKey: ["feedback-list", { status, targetFilter, priority, kind, module, q, mine, page, pageSize }],
    queryFn: ({ signal }) => fetchFeedbackList(
      token,
      { status, targetScope, repositoryId, priority, kind, module, q, mine, page, pageSize },
      signal,
    ),
    refetchInterval: (query) => {
      const hasRunning = query.state.data?.items.some(
        (item) => item.latest_run?.status === "queued" || item.latest_run?.status === "running",
      );
      return hasRunning ? 5000 : 20000;
    },
  });

  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  }

  function selectIssue(id: number | null) {
    const next = new URLSearchParams(params);
    if (id === null) next.delete("issue");
    else next.set("issue", String(id));
    setParams(next);
  }

  function refreshAll() {
    void queryClient.invalidateQueries({ queryKey: ["feedback-list"] });
    void queryClient.invalidateQueries({ queryKey: ["feedback-pending-summary"] });
  }

  const columns: TableColumnsType<FeedbackIssue> = [
    {
      title: "议题 / 模块",
      key: "title",
      width: "30%",
      render: (_value, item) => (
        <div className="list-cell-content">
          <strong className="list-primary">{item.title}</strong>
          <div className="feedback-meta-row">
            <span>#{item.id}</span>
            <span>{item.module}</span>
            <Tag color={KIND_COLORS[item.kind]}>{KIND_LABELS[item.kind]}</Tag>
            {item.attachment_count > 0 && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <Paperclip size={12} aria-hidden="true" /> {item.attachment_count} 图
              </span>
            )}
            {item.gitlab_issue_iid && item.gitlab_issue_url && (
              <a
                className="feedback-ref-chip"
                href={item.gitlab_issue_url}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                GitLab #{item.gitlab_issue_iid} <ExternalLink size={10} />
              </a>
            )}
            {item.gitlab_branch_name && (
              item.gitlab_branch_url ? (
                <a
                  className="feedback-ref-chip"
                  href={item.gitlab_branch_url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => event.stopPropagation()}
                >
                  {item.gitlab_branch_name} <ExternalLink size={10} />
                </a>
              ) : (
                <span className="feedback-ref-chip">本地分支 {item.gitlab_branch_name}</span>
              )
            )}
            {item.gitlab_mr_iid && item.gitlab_mr_url && (
              <a
                className="feedback-ref-chip"
                href={item.gitlab_mr_url}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                MR !{item.gitlab_mr_iid} <ExternalLink size={10} />
              </a>
            )}
          </div>
        </div>
      ),
    },
    {
      title: "反馈目标",
      key: "target",
      width: "16%",
      render: (_, item) => item.target_scope === "repository" ? item.repository_name ?? "项目名称待确认" : "平台本身",
    },
    {
      title: "优先级",
      key: "priority",
      width: "11%",
      render: (_, item) => <Tag color={PRIORITY_COLORS[item.priority]}>{item.priority}</Tag>,
    },
    {
      title: "进度",
      key: "progress",
      width: "21%",
      render: (_value, item) => <MiniProgress issue={item} />,
    },
    {
      title: "提交人",
      key: "reporter",
      width: "15%",
      render: (_value, item) => (
        <div>
          <div>{item.reporter_name}</div>
          <div className="list-secondary"><ListTime value={item.created_at} /></div>
        </div>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 76,
      render: (_value, item) => (
        <div className="table-icon-actions">
          {canAdmin && item.status === "pending_review" ? (
            <IconAction
              className="table-icon-btn is-primary"
              label="去审核"
              hint="去审核"
              type="text"
              size="small"
              icon={<ClipboardCheck size={15} />}
              onClick={(event) => { event.stopPropagation(); selectIssue(item.id); }}
            />
          ) : (
            <IconAction
              className="table-icon-btn"
              label="查看详情"
              hint="查看详情"
              type="text"
              size="small"
              icon={<Eye size={15} />}
              onClick={(event) => { event.stopPropagation(); selectIssue(item.id); }}
            />
          )}
        </div>
      ),
    },
  ];

  const data = listQuery.data;
  const hasFilters = status !== "all" || Boolean(targetFilter || priority || kind || module || q || mine);

  return (
    <div className="page">
      <PageHeader
        title="优化反馈"
        actions={
          <>
            <Button icon={<RefreshCw size={15} />} onClick={() => void listQuery.refetch()}>
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={15} />} onClick={() => setSubmitOpen(true)}>
              提交反馈
            </Button>
          </>
        }
      />

      <section className="list-surface">
        <ListStatusNav
          label="优化反馈状态"
          value={status}
          labels={STATUS_LABELS}
          counts={data?.status_counts}
          onChange={(next) => updateFilter("status", next)}
        />

        <ListToolbar>
          {showTargetSelector && (
            <ListSelect
              label="目标项目"
              value={targetFilter}
              onValueChange={(next) => updateFilter("target", next)}
              options={[
                { value: "", label: "全部" },
                { value: "platform", label: "平台本身" },
                ...availableTargets.map((repo) => ({
                  value: `repo:${repo.id}`,
                  label: repo.name,
                })),
              ]}
            />
          )}
          <ListSelect
            label="优先级"
            value={priority}
            onValueChange={(next) => updateFilter("priority", next)}
            options={[
              { value: "", label: "全部" },
              ...PRIORITY_OPTIONS.map(({ value, label }) => ({ value, label })),
            ]}
          />
          <ListSelect
            label="类型"
            value={kind}
            onValueChange={(next) => updateFilter("kind", next)}
            options={[
              { value: "", label: "全部" },
              ...KIND_OPTIONS.map(({ value, label }) => ({ value, label })),
            ]}
          />
          <ListSelect
            label="模块"
            value={module}
            onValueChange={(next) => updateFilter("module", next)}
            options={[{ value: "", label: "全部" }, ...MODULE_OPTIONS]}
          />
          <ListSearch
            key={q}
            label="搜索议题"
            value={q}
            placeholder="搜索标题、描述或编号…"
            onSearch={(next) => updateFilter("q", next)}
          />
          <Checkbox
            checked={mine}
            onChange={(event) => updateFilter("mine", event.target.checked ? "1" : "")}
          >
            仅看我提交的
          </Checkbox>
        </ListToolbar>

        <QueryState
          loading={listQuery.isLoading}
          error={listQuery.error instanceof Error ? listQuery.error : null}
          onRetry={() => void listQuery.refetch()}
        />

        {data && !listQuery.error && data.total === 0 ? <div className="catalog-empty">
          <strong>{hasFilters ? "没有符合条件的优化反馈" : "暂无优化反馈"}</strong>
          {!hasFilters && <p>提交评审体验或项目协作中的问题，可在这里跟进处理进度。</p>}
          {hasFilters
            ? <Button onClick={() => { const next = new URLSearchParams(params); for (const key of ["status", "target", "priority", "kind", "module", "q", "mine", "page"]) next.delete(key); setParams(next); }}>清空筛选</Button>
            : <Button type="primary" onClick={() => setSubmitOpen(true)}>提交第一条反馈</Button>}
        </div> : data && (
          <>
            <ListTable<FeedbackIssue>
              rowKey="id"
              tableLayout="fixed"
              columns={columns}
              dataSource={data.items}
              pagination={false}
              scroll={{ x: 820 }}
              locale={{ emptyText: "暂无匹配的优化反馈" }}
              onOpenRow={(record) => selectIssue(record.id)}
              rowLabel={(record) => `查看议题 #${record.id}`}
            />
            {data.total > 0 && (
              <Pagination
                page={data.page}
                pageSize={data.page_size}
                total={data.total}
                disabled={listQuery.isFetching}
                onPage={(nextPage) => {
                  const next = new URLSearchParams(params);
                  next.set("page", String(nextPage));
                  setParams(next);
                }}
                onPageSize={(nextSize) => {
                  const next = new URLSearchParams(params);
                  next.set("page_size", String(nextSize));
                  next.delete("page");
                  setParams(next);
                }}
              />
            )}
          </>
        )}
      </section>

      {submitOpen && <FeedbackSubmitModal
        token={token}
        open
        targets={availableTargets}
        onClose={() => setSubmitOpen(false)}
        onCreated={(created) => {
          refreshAll();
          selectIssue(created.id);
        }}
      />}

      <FeedbackDetailDrawer
        token={token}
        issueId={selectedId}
        canAdmin={canAdmin}
        onClose={() => selectIssue(null)}
        onUpdated={refreshAll}
      />
    </div>
  );
}
