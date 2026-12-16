import type { AgentReviewDetailProps } from './agent-review-run.entity';

export const REVIEW_PUBLISHER = Symbol('REVIEW_PUBLISHER');

export type PublicationStatus = 'SKIPPED' | 'PUBLISHED' | 'FAILED';

export interface ReviewPublishResult {
  status: PublicationStatus;
  message: string | null;
}

/** 评审结果外发回写端口：仅在 PRIMARY 模式下将评审结论同步至飞书或 GitLab MR。 */
export interface ReviewPublisher {
  publish(detail: AgentReviewDetailProps): Promise<ReviewPublishResult>;
}
