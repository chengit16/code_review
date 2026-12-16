import { Injectable } from '@nestjs/common';
import { MastraReviewEngine } from '../../../platform/mastra';
import type {
  ReviewExecutionInput,
  ReviewExecutionResult,
  ReviewExecutor,
} from '../domain/review-executor.port';

@Injectable()
export class MastraReviewExecutor implements ReviewExecutor {
  constructor(private readonly engine: MastraReviewEngine) {}

  execute(input: ReviewExecutionInput): Promise<ReviewExecutionResult> {
    return this.engine.execute(input);
  }
}
