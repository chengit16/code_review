/**
 * @description 全局影子双跑配置、语义追平度看板、待观察池及自动进化台账 API 契约。
 *
 * 仅封装管理台受保护接口调用与类型定义，不处理 Toast、路由跳转或组件内部草稿状态。
 */

import { apiRequest } from "./client";

/** 全局影子双跑与自动进化可写配置项。 */
export interface ShadowSettingsInput {
  /** 乐观锁版本号，防止并发覆盖。 */
  version: number;
  /** 是否开启所有启用仓库的自动影子双跑。 */
  auto_shadow_enabled: boolean;
  /** 影子独立调度通道并发数（1~10）。 */
  shadow_concurrency: number;
  /** 全局默认影子评审模型档案 ID；为空时按项目默认模型解析。 */
  default_shadow_model_profile_id: number | null;
  /** 每日 Skill 进化使用的强推理模型档案 ID。 */
  evolution_model_profile_id: number | null;
  /** 语义对齐与额外发现核验使用的裁判模型档案 ID。 */
  judge_model_profile_id: number | null;
  /** 单页代码差异行数上限（20~200）。 */
  page_lines: number;
  /** 单次任务最大翻页读取次数（0 表示不限，否则 1~1000）。 */
  max_reads: number;
  /** 单页模型最大输出 Token 数（0 表示不限，否则 256~65536）。 */
  max_output_tokens: number;
  /** 单次影子评审总超时秒数（0 表示不限，否则 30~3600）。 */
  timeout_seconds: number;
  /** 每日影子评审 Token 熔断上限（0 表示不限）。 */
  daily_shadow_token_limit: number;
  /** 每日自动进化与裁判 Token 熔断上限（0 表示不限）。 */
  daily_evolution_token_limit: number;
  /** 每日定时进化执行时间（北京时间 HH:MM）。 */
  evolution_schedule_time: string;
  /** 回放门禁全绿时是否自动发布并切换默认方案。 */
  auto_publish_enabled: boolean;
  /** 线上滑窗指标恶化时是否自动回滚至上一稳定方案。 */
  auto_rollback_enabled: boolean;
}

/** 全局影子双跑配置读模型，附加当日消耗与熔断状态。 */
export interface ShadowSettings extends ShadowSettingsInput {
  /** 最近更新时间（UTC）。 */
  updated_at: string;
  /** 当日（UTC）已记账及在途预留影子 Token 总数。 */
  today_shadow_tokens: number;
  /** 当前是否已触发影子日预算熔断。 */
  shadow_budget_exhausted: boolean;
}

/** 四类漏报归因数量分布。 */
export interface AttributionBreakdown {
  missing_skill: number;
  truncated_budget: number;
  missing_cross_file_context: number;
  project_specific: number;
}

/** 单日语义召回趋势点。 */
export interface ParityDayPoint {
  day: string;
  matched: number;
  missed: number;
  recall_rate: number | null;
}

/** 双路影子运行性能与 Token 消耗摘要。 */
export interface DualPerformanceSummary {
  completed_shadow_runs: number;
  failed_shadow_runs: number;
  avg_shadow_elapsed_seconds: number | null;
  total_shadow_tokens: number;
  today_evolution_tokens: number;
}

/** M5 微调数据集准备度统计。 */
export interface FineTuningReadiness {
  sft_positive_count: number;
  clean_silent_count: number;
  dpo_negative_count: number;
  sft_target: number;
  dpo_target: number;
  ready: boolean;
}

/** 单条 Skill 文本变更对比记录。 */
export interface SkillDiffEntry {
  action: "add" | "merge" | "refine" | "retire";
  before_skill_id: number | null;
  after_skill_id: number | null;
  before: { name: string; pattern: string; body: string } | null;
  after: { name: string; pattern: string; body: string } | null;
  rationale: string;
}

/** 进化批次台账摘要。 */
export interface EvolutionRunSummary {
  id: number;
  trigger_source: "scheduled" | "manual";
  window_since: string;
  window_until: string;
  basis_scheme_id: number | null;
  candidate_scheme_id: number | null;
  status: "queued" | "running" | "skipped" | "rejected" | "published" | "rolled_back" | "failed";
  reason: string | null;
  sample_summary: Record<string, unknown>;
  skill_diff: SkillDiffEntry[];
  gate_metrics: Record<string, unknown>;
  token_usage: Record<string, unknown>;
  started_at: string;
  finished_at: string | null;
}

/** 进化批次单样本配对回放明细。 */
export interface EvolutionReplayItem {
  id: number;
  sample_id: number;
  baseline_review_id: number | null;
  candidate_review_id: number | null;
  baseline_matched: boolean;
  candidate_matched: boolean;
  baseline_finding_count: number;
  candidate_finding_count: number;
  extra_findings_verified_rate: number | null;
  detail: Record<string, unknown>;
  created_at: string;
}

/** 进化批次详情（含回放明细）。 */
export interface EvolutionRunDetail extends EvolutionRunSummary {
  replays: EvolutionReplayItem[];
}

/** 标准化进化样本及待观察池条目。 */
export interface EvolutionSampleItem {
  id: number;
  job_id: number;
  repository_id: number;
  repository_name: string;
  mr_group_key: string;
  base_sha: string;
  head_sha: string;
  source_attempt_id: number | null;
  agent_review_id: number | null;
  scheme_id: number | null;
  sample_role: "matched_positive" | "missed_positive" | "negative_guard" | "clean_silent";
  ocr_finding_id: string | null;
  agent_finding_index: number | null;
  match_verdict: string;
  miss_category:
    | "missing_skill"
    | "truncated_budget"
    | "missing_cross_file_context"
    | "project_specific"
    | null;
  generalization_status: "generalizable" | "pending_observation" | "digested" | "ignored";
  abstracted_pattern: string | null;
  judge_confidence: number | null;
  judge_rationale: string | null;
  path: string | null;
  line: number | null;
  created_at: string;
  updated_at: string;
}

/** 追平度与自动进化看板聚合读模型。 */
export interface ParityDashboard {
  days: number;
  default_scheme_id: number;
  default_scheme_name: string;
  matched_positive: number;
  missed_positive: number;
  negative_guard: number;
  clean_silent: number;
  semantic_recall_rate: number | null;
  undigested_missing_skill: number;
  pending_observation_count: number;
  attribution: AttributionBreakdown;
  trend: ParityDayPoint[];
  performance: DualPerformanceSummary;
  finetuning: FineTuningReadiness;
  recent_runs: EvolutionRunSummary[];
}

export const shadowSettingsKey = ["agent-shadow-settings"] as const;
export const evolutionDashboardKey = (days: number) =>
  ["agent-evolution-dashboard", days] as const;

/** 读取全局影子双跑与自动进化配置。 */
export function getShadowSettings(token: string, signal?: AbortSignal) {
  return apiRequest<ShadowSettings>(token, "/api/agent/shadow-settings", { signal });
}

/** 保存全局影子双跑与自动进化配置（服务端校验版本号防止并发覆盖）。 */
export function saveShadowSettings(token: string, input: ShadowSettingsInput) {
  return apiRequest<ShadowSettings>(token, "/api/agent/shadow-settings", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** 读取近 N 天语义追平度、漏报归因、微调准备度及近期进化批次。 */
export function getEvolutionDashboard(token: string, days: number, signal?: AbortSignal) {
  return apiRequest<ParityDashboard>(token, `/api/agent/evolution/dashboard?days=${days}`, {
    signal,
  });
}

/** 查询进化样本或待观察样本池。 */
export function getEvolutionSamples(
  token: string,
  params: {
    sample_role?: string;
    generalization_status?: string;
    miss_category?: string;
    limit?: number;
  },
  signal?: AbortSignal,
) {
  const search = new URLSearchParams();
  if (params.sample_role) search.set("sample_role", params.sample_role);
  if (params.generalization_status) search.set("generalization_status", params.generalization_status);
  if (params.miss_category) search.set("miss_category", params.miss_category);
  if (params.limit) search.set("limit", String(params.limit));
  const query = search.toString();
  return apiRequest<EvolutionSampleItem[]>(
    token,
    `/api/agent/evolution/samples${query ? `?${query}` : ""}`,
    { signal },
  );
}

/** 管理员更新待观察池样本状态（升入全局进化池或忽略）。 */
export function updateEvolutionSampleStatus(
  token: string,
  sampleId: number,
  status: "generalizable" | "pending_observation" | "ignored",
) {
  return apiRequest<EvolutionSampleItem>(token, `/api/agent/evolution/samples/${sampleId}/status`, {
    method: "PUT",
    body: JSON.stringify({ status }),
  });
}

/** 获取单次进化批次详情（含 Skill 变更与配对回放明细）。 */
export function getEvolutionRunDetail(token: string, runId: number, signal?: AbortSignal) {
  return apiRequest<EvolutionRunDetail>(token, `/api/agent/evolution/runs/${runId}`, { signal });
}

/** 向后台 Worker 入队一次手动自动进化任务（HTTP 仅写库返回 202）。 */
export function triggerManualEvolution(
  token: string,
  input: { window_days: number; force: boolean },
) {
  return apiRequest<EvolutionRunDetail>(token, "/api/agent/evolution/runs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** 一键回滚指定已自动发布的进化方案至上一稳定版本。 */
export function rollbackEvolutionRun(
  token: string,
  runId: number,
  input: { reason: string; pause_auto_publish: boolean },
) {
  return apiRequest<EvolutionRunDetail>(token, `/api/agent/evolution/runs/${runId}/rollback`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
