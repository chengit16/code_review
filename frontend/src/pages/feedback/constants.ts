/** @description 优化反馈状态、优先级、类型与模块展示映射；仅用于界面呈现，不代替服务端校验。 */

import type {
  AutomationStageState,
  FeedbackKind,
  FeedbackModule,
  FeedbackPriority,
  FeedbackStatus,
} from "../../api/feedback";

/** 状态筛选导航顺序与中文名称。 */
export const STATUS_LABELS: Record<"all" | FeedbackStatus, string> = {
  all: "全部",
  pending_review: "待审核",
  analyzing: "分析中",
  developing: "开发中",
  verifying: "待验证",
  resolved: "已上线",
  rejected: "已驳回",
};

/** 状态对应的 Ant Design Tag 颜色。 */
export const STATUS_COLORS: Record<FeedbackStatus, string> = {
  pending_review: "orange",
  analyzing: "purple",
  developing: "blue",
  verifying: "cyan",
  resolved: "green",
  rejected: "red",
};

/** 优先级选项与展示色。 */
export const PRIORITY_OPTIONS: { value: FeedbackPriority; label: string; color: string }[] = [
  { value: "P0", label: "P0 紧急", color: "red" },
  { value: "P1", label: "P1 高", color: "orange" },
  { value: "P2", label: "P2 中", color: "blue" },
  { value: "P3", label: "P3 低", color: "default" },
];

/** 优先级颜色映射。 */
export const PRIORITY_COLORS: Record<FeedbackPriority, string> = {
  P0: "red",
  P1: "orange",
  P2: "blue",
  P3: "default",
};

/** 反馈类型选项与展示色。 */
export const KIND_OPTIONS: { value: FeedbackKind; label: string; color: string }[] = [
  { value: "bug", label: "功能缺陷", color: "red" },
  { value: "optimization", label: "体验优化", color: "blue" },
  { value: "feature", label: "新需求", color: "purple" },
];

/** 反馈类型标签映射。 */
export const KIND_LABELS: Record<FeedbackKind, string> = {
  bug: "功能缺陷",
  optimization: "体验优化",
  feature: "新需求",
};

/** 反馈类型颜色映射。 */
export const KIND_COLORS: Record<FeedbackKind, string> = {
  bug: "red",
  optimization: "blue",
  feature: "purple",
};

/** 所属模块列表。 */
export const MODULE_OPTIONS: { value: FeedbackModule; label: string }[] = [
  { value: "评审任务", label: "评审任务" },
  { value: "评审发现", label: "评审发现" },
  { value: "飞书通知", label: "飞书通知" },
  { value: "项目配置", label: "项目配置" },
  { value: "其他", label: "其他" },
];

/** 自动化子阶段中文标签。 */
export const STAGE_LABELS: Record<AutomationStageState, string> = {
  pending: "待执行",
  running: "执行中",
  done: "已完成",
  failed: "失败",
  skipped: "已跳过",
};

/** 6 步进度条对应的步骤序号。 */
export const STATUS_STEP_INDEX: Record<FeedbackStatus, number> = {
  pending_review: 1,
  analyzing: 2,
  developing: 3,
  verifying: 4,
  resolved: 5,
  rejected: 1,
};

/** 事件类型对应的中文标题。 */
export const EVENT_TITLES: Record<string, string> = {
  submitted: "提交反馈",
  comment: "补充说明",
  approved: "审核通过",
  rejected: "审核驳回",
  stage_changed: "进度更新",
  automation_started: "启动 AI 自动化",
  automation_stage: "AI 阶段产出",
  automation_succeeded: "AI 自动化完成",
  automation_failed: "AI 自动化失败",
};
