import { Module } from '@nestjs/common';
import { AgentSchemeModule } from '../agent-scheme/agent-scheme.module';
import { AgentReviewController } from './agent-review.controller';
import { AgentReviewService } from './application/agent-review.service';
import { AGENT_REVIEW_REPOSITORY } from './domain/agent-review.repository';
import { REVIEW_EXECUTOR } from './domain/review-executor.port';
import { AgentReviewPrismaRepository } from './infrastructure/agent-review.prisma.repository';
import { MastraReviewExecutor } from './infrastructure/mastra-review.executor';

@Module({
  imports: [AgentSchemeModule],
  controllers: [AgentReviewController],
  providers: [
    AgentReviewService,
    {
      provide: AGENT_REVIEW_REPOSITORY,
      useClass: AgentReviewPrismaRepository,
    },
    {
      provide: REVIEW_EXECUTOR,
      useClass: MastraReviewExecutor,
    },
  ],
  exports: [AgentReviewService],
})
export class AgentReviewModule {}
