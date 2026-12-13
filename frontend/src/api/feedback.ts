/**
 * @description 优化反馈 API 契约与请求服务。
 *
 * 负责列表查询、截图上传、提单、审核、进度推进、AI 自动化重试及管理员联动配置；
 * 不负责页面弹窗、Toast 或服务端授权判断。
 */

import { ApiError, apiRequest } from "./client";
import { createRequestSignal } from "./requestSignal";

/** 优化反馈优先级。 */
export type FeedbackPriority = "P0" | "P1" | "P2" | "P3";

/** 优化反馈类型。 */
export type FeedbackKind = "bug" | "optimization" | "feature";

/** 优化反馈所属模块。 */
export type FeedbackModule = "评审任务" | "评审发现" | "飞书通知" | "项目配置" | "其他";

/** 优化反馈目标范围：平台本身或已接入业务仓库。 */
export type FeedbackTargetScope = "platform" | "repository";

/** 可选业务项目摘要。 */
export interface FeedbackTargetRepo {
  id: number;
  name: string;
  target_branch: string;
}

/** 优化反馈生命周期状态。 */
export type FeedbackStatus =
  | "pending_review"
  | "analyzing"
  | "developing"
  | "verifying"
  | "resolved"
  | "rejected";

/** AI 自动化单阶段执行状态。 */
export type AutomationStageState = "pending" | "running" | "done" | "failed" | "skipped";

/** 截图附件元数据。 */
export interface FeedbackAttachment {
  id: number;
  issue_id: number | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

/** 议题时间线节点。 */
export interface FeedbackEvent {
  id: number;
  issue_id: number;
  actor_kind: "user" | "admin" | "ai_worker";
  actor_name: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  content: string;
  ref_label: string | null;
  ref_url: string | null;
  created_at: string;
}

/** AI 阶段 1 结构化分析与方案草稿。 */
export interface FeedbackAnalysisResult {
  root_cause: string;
  affected_files: string[];
  solution_steps: string[];
  test_points: string[];
  branch_slug?: string;
}

/** 方案 B 档位 2 AI 自动化运行记录。 */
export interface FeedbackAutomationRun {
  id: number;
  issue_id: number;
  status: "queued" | "running" | "succeeded" | "failed";
  analysis_stage: AutomationStageState;
  issue_stage: AutomationStageState;
  branch_stage: AutomationStageState;
  draft_code_stage: AutomationStageState;
  mr_stage: AutomationStageState;
  worker_id: string | null;
  model_profile_id: number | null;
  commit_sha: string | null;
  applied_files: string[];
  error_message: string | null;
  triggered_by: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

/** 优化反馈列表项。 */
export interface FeedbackIssue {
  id: number;
  target_scope: FeedbackTargetScope;
  repository_id: number | null;
  repository_name: string | null;
  priority: FeedbackPriority;
  kind: FeedbackKind;
  module: FeedbackModule;
  title: string;
  description: string;
  status: FeedbackStatus;
  progress_summary: string;
  reporter_id: number | null;
  reporter_name: string;
  reviewer_name: string | null;
  review_note: string | null;
  analysis_result: FeedbackAnalysisResult | null;
  gitlab_issue_iid: number | null;
  gitlab_issue_url: string | null;
  gitlab_branch_name: string | null;
  gitlab_branch_url: string | null;
  gitlab_mr_iid: number | null;
  gitlab_mr_url: string | null;
  revision: number;
  attachment_count: number;
  latest_run: FeedbackAutomationRun | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

/** 优化反馈详情（含附件与完整时间线）。 */
export interface FeedbackDetail extends FeedbackIssue {
  attachments: FeedbackAttachment[];
  events: FeedbackEvent[];
}

/** 列表响应。 */
export interface FeedbackListResponse {
  items: FeedbackIssue[];
  total: number;
  page: number;
  page_size: number;
  status_counts: Record<string, number>;
}

/** 管理员自动化联动配置响应（不含 Token 明文）。 */
export interface FeedbackAutomationConfig {
  platform_enabled: boolean;
  local_repo_path: string;
  local_base_branch: string;
  local_auto_push: boolean;
  repository_enabled: boolean;
  enabled: boolean;
  gitlab_url: string;
  gitlab_project_id: number | null;
  base_branch: string;
  has_gitlab_token: boolean;
  model_profile_id: number | null;
  auto_draft_code: boolean;
  auto_create_mr: boolean;
  feishu_notify_enabled: boolean;
  has_feishu_webhook: boolean;
  version: number;
  updated_at: string;
}

/** 列表查询参数。 */
export interface FeedbackListParams {
  status?: string;
  priority?: string;
  kind?: string;
  module?: string;
  targetScope?: string;
  repositoryId?: number;
  q?: string;
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

function authHeaders(token: string): Record<string, string> {
  if (token.startsWith("session:")) {
    return { Authorization: `Bearer ${token.slice(8)}` };
  }
  return token ? { "X-Admin-Token": token } : {};
}

/** 查询优化反馈分页列表及全范围状态统计。 */
export function fetchFeedbackList(
  token: string,
  params: FeedbackListParams,
  signal?: AbortSignal,
): Promise<FeedbackListResponse> {
  const query = new URLSearchParams();
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.priority) query.set("priority", params.priority);
  if (params.kind) query.set("kind", params.kind);
  if (params.module) query.set("module", params.module);
  if (params.targetScope) query.set("target_scope", params.targetScope);
  if (params.repositoryId) query.set("repository_id", String(params.repositoryId));
  if (params.q) query.set("q", params.q);
  if (params.mine) query.set("mine", "true");
  query.set("page", String(params.page ?? 1));
  query.set("page_size", String(params.pageSize ?? 20));
  return apiRequest<FeedbackListResponse>(token, `/api/feedback?${query}`, { signal });
}

/** 获取可关联的已接入业务项目名称清单。 */
export function fetchFeedbackTargets(
  token: string,
  signal?: AbortSignal,
): Promise<FeedbackTargetRepo[]> {
  return apiRequest<FeedbackTargetRepo[]>(token, "/api/feedback/targets", { signal });
}

/** 获取单条议题详情、截图附件与进展时间线。 */
export function fetchFeedbackDetail(
  token: string,
  issueId: number,
  signal?: AbortSignal,
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, `/api/feedback/${issueId}`, { signal });
}

/** 上传单张反馈截图；以原始二进制流发送并在服务端校验魔数与 5MB 上限。 */
export async function uploadFeedbackAttachment(
  token: string,
  file: File,
  signal?: AbortSignal,
): Promise<FeedbackAttachment> {
  const request = createRequestSignal(signal);
  try {
    const response = await fetch("/api/feedback/attachments", {
      method: "POST",
      credentials: "same-origin",
      signal: request.signal,
      headers: {
        ...authHeaders(token),
        "Content-Type": file.type || "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name || "screenshot.png"),
      },
      body: file,
    });
    if (!response.ok) {
      let message = `上传失败（${response.status}）`;
      try {
        const data: unknown = await response.json();
        if (typeof data === "object" && data !== null && "detail" in data && typeof data.detail === "string") {
          message = data.detail;
        }
      } catch {
        // 忽略非 JSON 错误体
      }
      throw new ApiError(response.status, message);
    }
    return await response.json() as FeedbackAttachment;
  } finally {
    request.dispose();
  }
}

/** 携带认证信息读取截图二进制并生成 ObjectURL；使用方卸载时须 revokeObjectURL。 */
export async function fetchAttachmentObjectUrl(
  token: string,
  url: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(url, {
    credentials: "same-origin",
    signal,
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new ApiError(response.status, "加载截图失败");
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

/** 提交新的优化反馈议题。 */
export function createFeedbackIssue(
  token: string,
  payload: {
    target_scope?: FeedbackTargetScope;
    repository_id?: number | null;
    priority: FeedbackPriority;
    kind: FeedbackKind;
    module: FeedbackModule;
    title: string;
    description: string;
    attachment_ids: number[];
  },
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, "/api/feedback", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 在议题时间线追加补充说明。 */
export function postFeedbackComment(
  token: string,
  issueId: number,
  content: string,
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, `/api/feedback/${issueId}/comments`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
}

/** 管理员审核议题：通过后自动入队方案 B AI 自动化，驳回须填写原因。 */
export function reviewFeedbackIssue(
  token: string,
  issueId: number,
  payload: {
    decision: "approve" | "reject";
    note: string;
    priority?: FeedbackPriority;
    expected_revision?: number;
  },
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, `/api/feedback/${issueId}/review`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 管理员推进/回退研发与验证阶段或更新进展说明。 */
export function updateFeedbackProgress(
  token: string,
  issueId: number,
  payload: {
    status?: "analyzing" | "developing" | "verifying" | "resolved";
    note: string;
    priority?: FeedbackPriority;
    ref_label?: string;
    ref_url?: string;
    expected_revision?: number;
  },
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, `/api/feedback/${issueId}/progress`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** 管理员手动补触发或断点重试方案 B AI 自动化。 */
export function retryFeedbackAutomation(
  token: string,
  issueId: number,
): Promise<FeedbackDetail> {
  return apiRequest<FeedbackDetail>(token, `/api/feedback/${issueId}/automation/retry`, {
    method: "POST",
  });
}

/** 管理员读取优化反馈联动配置。 */
export function fetchFeedbackConfig(
  token: string,
  signal?: AbortSignal,
): Promise<FeedbackAutomationConfig> {
  return apiRequest<FeedbackAutomationConfig>(token, "/api/feedback/config", { signal });
}

/** 管理员保存优化反馈联动配置。 */
export function updateFeedbackConfig(
  token: string,
  payload: {
    platform_enabled: boolean;
    local_repo_path: string;
    local_base_branch: string;
    local_auto_push: boolean;
    repository_enabled: boolean;
    enabled: boolean;
    gitlab_url: string;
    gitlab_project_id: number | null;
    base_branch: string;
    gitlab_token?: string;
    clear_gitlab_token?: boolean;
    model_profile_id: number | null;
    auto_draft_code: boolean;
    auto_create_mr: boolean;
    expected_version?: number;
  },
): Promise<FeedbackAutomationConfig> {
  return apiRequest<FeedbackAutomationConfig>(token, "/api/feedback/config", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** 管理员校验本平台本地 Git 仓库路径可访问性与基线分支。 */
export function testFeedbackLocalRepo(
  token: string,
): Promise<{ ok: boolean; repo_path: string; base_branch: string; head_sha: string; remote_url: string }> {
  return apiRequest(token, "/api/feedback/config/test-local", { method: "POST" });
}

/** 管理员校验当前保存的 GitLab 联动配置连通性。 */
export function testFeedbackConfig(
  token: string,
): Promise<{ ok: boolean; project_name: string; web_url: string; base_branch: string; head_sha: string }> {
  return apiRequest(token, "/api/feedback/config/test", { method: "POST" });
}
