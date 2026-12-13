/**
 * @description 优化反馈详情抽屉：展示 6 阶段进度、AI 自动化流水线、截图、审核与进展时间线。
 *
 * 负责单条议题详情查询与操作编排；canEdit 仅控制界面显示，服务端仍为最终授权边界。
 */

import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, Drawer, Input, Select, Spin, Steps, Tag } from "antd";
import { Copy, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import {
  fetchFeedbackDetail,
  postFeedbackComment,
  retryFeedbackAutomation,
  reviewFeedbackIssue,
  updateFeedbackProgress,
  type FeedbackDetail,
  type FeedbackPriority,
} from "../../api/feedback";
import { copyText } from "../../ui/clipboard";
import { ListTime } from "../../ui/ListControls";
import { FeedbackAttachments } from "./FeedbackAttachments";
import {
  EVENT_TITLES,
  KIND_COLORS,
  KIND_LABELS,
  PRIORITY_COLORS,
  PRIORITY_OPTIONS,
  STAGE_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  STATUS_STEP_INDEX,
} from "./constants";

/** 详情抽屉参数。 */
export interface FeedbackDetailDrawerProps {
  /** 会话或管理令牌。 */
  token: string;
  /** 当前查看的议题 ID；为 null 时关闭抽屉。 */
  issueId: number | null;
  /** 是否具有管理员审核与推进界面权限；服务端仍做独立授权。 */
  canAdmin: boolean;
  /** 关闭抽屉回调。 */
  onClose: () => void;
  /** 变更成功后通知父页刷新列表缓存。 */
  onUpdated: () => void;
}

function AutomationSection({
  detail,
  canAdmin,
  busy,
  onRetry,
  onCopyBranch,
}: {
  detail: FeedbackDetail;
  canAdmin: boolean;
  busy: boolean;
  onRetry: () => void;
  onCopyBranch: (cmd: string) => void;
}) {
  const run = detail.latest_run;
  const analysis = detail.analysis_result;
  if (!run && !analysis && !detail.gitlab_issue_iid && !detail.gitlab_branch_name) {
    if (canAdmin && ["analyzing", "developing"].includes(detail.status)) {
      return (
        <div className="feedback-ai-card">
          <div className="feedback-section-head" style={{ marginBottom: 0 }}>
            <span>方案 B AI 自动化联动</span>
            <Button size="small" loading={busy} onClick={onRetry}>
              立即启动 AI 分析与建分支
            </Button>
          </div>
        </div>
      );
    }
    return null;
  }

  const stages = run
    ? [
        { key: "analysis", label: "1. AI 分析", state: run.analysis_stage },
        { key: "issue", label: "2. GitLab Issue", state: run.issue_stage },
        { key: "branch", label: "3. 开发分支", state: run.branch_stage },
        { key: "draft", label: "4. 代码草稿", state: run.draft_code_stage },
        { key: "mr", label: "5. Draft MR", state: run.mr_stage },
      ]
    : [];

  return (
    <div className="feedback-ai-card">
      <div className="feedback-section-head" style={{ marginBottom: 0 }}>
        <span>方案 B AI 自动化联动{run?.worker_id ? ` · ${run.worker_id}` : ""}</span>
        {canAdmin && (!run || run.status === "failed") && (
          <Button size="small" icon={<RefreshCw size={12} />} loading={busy} onClick={onRetry}>
            重试自动化
          </Button>
        )}
      </div>

      {stages.length > 0 && (
        <div className="feedback-ai-stages">
          {stages.map((stg) => (
            <div className={`feedback-ai-stage is-${stg.state}`} key={stg.key}>
              <strong>{stg.label}</strong>
              <span>{STAGE_LABELS[stg.state]}</span>
            </div>
          ))}
        </div>
      )}

      {run?.status === "failed" && run.error_message && (
        <Alert type="error" showIcon message={run.error_message} />
      )}

      {(detail.gitlab_issue_iid || detail.gitlab_branch_name || detail.gitlab_mr_iid) && (
        <div className="feedback-meta-row" style={{ marginTop: 0 }}>
          {detail.gitlab_issue_iid && detail.gitlab_issue_url && (
            <a className="feedback-ref-chip" href={detail.gitlab_issue_url} target="_blank" rel="noreferrer">
              GitLab #{detail.gitlab_issue_iid} <ExternalLink size={11} />
            </a>
          )}
          {detail.gitlab_branch_name && (
            detail.gitlab_branch_url ? (
              <a className="feedback-ref-chip" href={detail.gitlab_branch_url} target="_blank" rel="noreferrer">
                分支 {detail.gitlab_branch_name} <ExternalLink size={11} />
              </a>
            ) : (
              <button
                type="button"
                className="feedback-ref-chip"
                style={{ cursor: "pointer" }}
                onClick={() => onCopyBranch(`git checkout ${detail.gitlab_branch_name}`)}
                title="点击复制本地切换分支命令"
              >
                git checkout {detail.gitlab_branch_name} <Copy size={11} />
              </button>
            )
          )}
          {detail.gitlab_mr_iid && detail.gitlab_mr_url && (
            <a className="feedback-ref-chip" href={detail.gitlab_mr_url} target="_blank" rel="noreferrer">
              Draft MR !{detail.gitlab_mr_iid} <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}

      {analysis && (
        <div className="feedback-analysis-box">
          <div><strong>根因定位：</strong>{analysis.root_cause}</div>
          {analysis.affected_files.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <strong>涉及文件：</strong>{" "}
              {analysis.affected_files.map((file) => (
                <Tag key={file} style={{ marginBottom: 4 }}>{file}</Tag>
              ))}
            </div>
          )}
          {analysis.solution_steps.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <strong>方案草稿：</strong>
              <ol>{analysis.solution_steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
            </div>
          )}
          {analysis.test_points.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <strong>验证要点：</strong>
              <ul>{analysis.test_points.map((pt, i) => <li key={i}>{pt}</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 议题详情、管理员审核/推进与 AI 自动化进度抽屉。 */
export function FeedbackDetailDrawer({
  token,
  issueId,
  canAdmin,
  onClose,
  onUpdated,
}: FeedbackDetailDrawerProps) {
  const { message } = App.useApp();
  const [adminNote, setAdminNote] = useState("");
  const [adminPriority, setAdminPriority] = useState<FeedbackPriority>("P2");
  const [commentText, setCommentText] = useState("");
  const [busy, setBusy] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["feedback-detail", issueId],
    enabled: issueId !== null,
    queryFn: ({ signal }) => fetchFeedbackDetail(token, issueId as number, signal),
    // AI 自动化排队或执行期间每 3 秒轮询，实时展示阶段推进与产物链接。
    refetchInterval: (query) => {
      const state = query.state.data?.latest_run?.status;
      return state === "queued" || state === "running" ? 3000 : false;
    },
  });

  const detail = detailQuery.data;

  const detailPriority = detail?.priority;
  useEffect(() => {
    if (detailPriority) {
      setAdminPriority(detailPriority);
    }
    setAdminNote("");
    setCommentText("");
  }, [issueId, detailPriority]);

  async function runAction(task: () => Promise<FeedbackDetail>, successText: string) {
    setBusy(true);
    try {
      await task();
      message.success(successText);
      setAdminNote("");
      setCommentText("");
      await detailQuery.refetch();
      onUpdated();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  function renderStepper(item: FeedbackDetail) {
    const isRejected = item.status === "rejected";
    const stepIndex = STATUS_STEP_INDEX[item.status];
    const items = [
      { title: "已提交" },
      { title: isRejected ? "已驳回" : "审核通过" },
      { title: "分析中" },
      { title: "开发中" },
      { title: "待验证" },
      { title: "已上线" },
    ];
    return (
      <Steps
        size="small"
        current={stepIndex}
        status={isRejected ? "error" : item.status === "resolved" ? "finish" : "process"}
        items={items}
      />
    );
  }

  return (
    <Drawer
      open={issueId !== null}
      width={620}
      onClose={onClose}
      title={detail ? `#${detail.id} ${detail.title}` : "议题详情"}
      destroyOnHidden
    >
      {detailQuery.isLoading && <div style={{ padding: 40, textAlign: "center" }}><Spin /></div>}
      {detailQuery.isError && (
        <Alert
          type="error"
          message={detailQuery.error instanceof Error ? detailQuery.error.message : "加载详情失败"}
        />
      )}
      {detail && (
        <div className="feedback-drawer-stack">
          <div className="feedback-title-row">
            <Tag color={detail.target_scope === "repository" ? "cyan" : "geekblue"}>
              {detail.target_scope === "repository" && detail.repository_name ? detail.repository_name : "平台本身"}
            </Tag>
            <Tag color={PRIORITY_COLORS[detail.priority]}>{detail.priority}</Tag>
            <Tag color={KIND_COLORS[detail.kind]}>{KIND_LABELS[detail.kind]}</Tag>
            <Tag color={STATUS_COLORS[detail.status]}>{STATUS_LABELS[detail.status]}</Tag>
            <Tag>{detail.module}</Tag>
            <span style={{ fontSize: 12, color: "#666" }}>
              提交人：{detail.reporter_name} · <ListTime value={detail.created_at} />
            </span>
          </div>

          {renderStepper(detail)}

          {canAdmin && detail.status === "pending_review" && (
            <div className="feedback-admin-panel">
              <div className="feedback-section-head" style={{ marginBottom: 0 }}>
                <span>管理员审核</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  定级
                  <Select
                    size="small"
                    aria-label="审核优先级"
                    value={adminPriority}
                    onChange={setAdminPriority}
                    options={PRIORITY_OPTIONS.map(({ value, label }) => ({ value, label }))}
                    style={{ width: 96 }}
                  />
                </span>
              </div>
              <Input.TextArea
                rows={2}
                value={adminNote}
                placeholder="填写审核意见（驳回时必填；通过后自动唤醒后台 Worker 执行分析与建分支）"
                onChange={(event) => setAdminNote(event.target.value)}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button
                  type="primary"
                  size="small"
                  loading={busy}
                  onClick={() => void runAction(
                    () => reviewFeedbackIssue(token, detail.id, {
                      decision: "approve",
                      note: adminNote,
                      priority: adminPriority,
                      expected_revision: detail.revision,
                    }),
                    "审核通过，已进入分析阶段",
                  )}
                >
                  审核通过并启动 AI 自动化
                </Button>
                <Button
                  danger
                  size="small"
                  loading={busy}
                  onClick={() => {
                    if (!adminNote.trim()) {
                      message.warning("驳回时请填写原因说明");
                      return;
                    }
                    void runAction(
                      () => reviewFeedbackIssue(token, detail.id, {
                        decision: "reject",
                        note: adminNote,
                        priority: adminPriority,
                        expected_revision: detail.revision,
                      }),
                      "已驳回该议题",
                    );
                  }}
                >
                  驳回
                </Button>
              </div>
            </div>
          )}

          {canAdmin && ["analyzing", "developing", "verifying"].includes(detail.status) && (
            <div className="feedback-admin-panel">
              <div className="feedback-section-head" style={{ marginBottom: 0 }}>
                <span>进度推进</span>
                <span>当前：{STATUS_LABELS[detail.status]}</span>
              </div>
              <Input.TextArea
                rows={2}
                value={adminNote}
                placeholder="补充开发进展、测试验证结果或上线版本说明"
                onChange={(event) => setAdminNote(event.target.value)}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {detail.status === "analyzing" && (
                  <Button
                    type="primary"
                    size="small"
                    loading={busy}
                    onClick={() => void runAction(
                      () => updateFeedbackProgress(token, detail.id, {
                        status: "developing",
                        note: adminNote,
                        expected_revision: detail.revision,
                      }),
                      "已进入开发中",
                    )}
                  >
                    切入开发中
                  </Button>
                )}
                {detail.status === "developing" && (
                  <Button
                    type="primary"
                    size="small"
                    loading={busy}
                    onClick={() => void runAction(
                      () => updateFeedbackProgress(token, detail.id, {
                        status: "verifying",
                        note: adminNote,
                        expected_revision: detail.revision,
                      }),
                      "已进入待验证",
                    )}
                  >
                    开发完成 → 待验证
                  </Button>
                )}
                {detail.status === "verifying" && (
                  <>
                    <Button
                      type="primary"
                      size="small"
                      loading={busy}
                      onClick={() => void runAction(
                        () => updateFeedbackProgress(token, detail.id, {
                          status: "resolved",
                          note: adminNote,
                          expected_revision: detail.revision,
                        }),
                        "已标记上线解决",
                      )}
                    >
                      验证通过 → 已上线
                    </Button>
                    <Button
                      size="small"
                      loading={busy}
                      onClick={() => void runAction(
                        () => updateFeedbackProgress(token, detail.id, {
                          status: "developing",
                          note: adminNote || "验证未通过，退回开发继续处理",
                          expected_revision: detail.revision,
                        }),
                        "已退回开发中",
                      )}
                    >
                      退回开发中
                    </Button>
                  </>
                )}
                <Button
                  size="small"
                  loading={busy}
                  onClick={() => {
                    if (!adminNote.trim()) {
                      message.warning("请先填写进展说明");
                      return;
                    }
                    void runAction(
                      () => updateFeedbackProgress(token, detail.id, {
                        note: adminNote,
                        expected_revision: detail.revision,
                      }),
                      "已补充进度动态",
                    );
                  }}
                >
                  仅追加动态
                </Button>
              </div>
            </div>
          )}

          <AutomationSection
            detail={detail}
            canAdmin={canAdmin}
            busy={busy}
            onRetry={() => void runAction(
              () => retryFeedbackAutomation(token, detail.id),
              "已重新入队执行 AI 自动化",
            )}
            onCopyBranch={(cmd) => {
              void copyText(cmd)
                .then(() => message.success("已复制分支切换命令"))
                .catch(() => message.info(`请手动复制：${cmd}`));
            }}
          />

          <div>
            <div className="feedback-section-head"><span>详细描述</span></div>
            <div className="feedback-desc-box">{detail.description}</div>
          </div>

          <FeedbackAttachments token={token} attachments={detail.attachments} />

          <div>
            <div className="feedback-section-head"><span>进展时间线（{detail.events.length}）</span></div>
            <div className="feedback-timeline">
              {detail.events.map((evt) => (
                <div
                  className={`feedback-tl-item${evt.actor_kind === "ai_worker" ? " is-ai" : ""}`}
                  key={evt.id}
                >
                  <div className="feedback-tl-head">
                    <span>{EVENT_TITLES[evt.event_type] ?? evt.event_type} · {evt.actor_name}</span>
                    <span style={{ fontWeight: 400, fontSize: 12, color: "#8c8c8c" }}>
                      <ListTime value={evt.created_at} />
                    </span>
                  </div>
                  <div className="feedback-tl-body">{evt.content}</div>
                  {evt.ref_label && (
                    evt.ref_url ? (
                      <a
                        className="feedback-ref-chip"
                        style={{ marginTop: 4 }}
                        href={evt.ref_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {evt.ref_label} <ExternalLink size={11} />
                      </a>
                    ) : (
                      <span className="feedback-ref-chip" style={{ marginTop: 4 }}>{evt.ref_label}</span>
                    )
                  )}
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <Input
              value={commentText}
              placeholder="补充说明、复现线索或验证反馈…"
              onChange={(event) => setCommentText(event.target.value)}
              onPressEnter={() => {
                if (commentText.trim() && !busy) {
                  void runAction(
                    () => postFeedbackComment(token, detail.id, commentText),
                    "已发表补充说明",
                  );
                }
              }}
            />
            <Button
              loading={busy}
              onClick={() => {
                if (!commentText.trim()) return;
                void runAction(
                  () => postFeedbackComment(token, detail.id, commentText),
                  "已发表补充说明",
                );
              }}
            >
              发送
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
}
