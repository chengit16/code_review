export const REASONING_EFFORTS = ['NONE', 'LOW', 'MEDIUM', 'HIGH'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const REVIEW_RUN_MODES = ['SHADOW', 'PRIMARY'] as const;
export type ReviewRunMode = (typeof REVIEW_RUN_MODES)[number];

export const REVIEW_RUN_STATUSES = [
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
] as const;
export type ReviewRunStatus = (typeof REVIEW_RUN_STATUSES)[number];

export const FINDING_SEVERITIES = [
  'CRITICAL',
  'HIGH',
  'MEDIUM',
  'LOW',
  'INFO',
] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];
