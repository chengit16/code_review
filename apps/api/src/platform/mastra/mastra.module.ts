import { Global, Module } from '@nestjs/common';
import { MastraReviewEngine } from './mastra-review.engine';

@Global()
@Module({
  providers: [MastraReviewEngine],
  exports: [MastraReviewEngine],
})
export class MastraModule {}
