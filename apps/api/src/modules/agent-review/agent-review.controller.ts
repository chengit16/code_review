import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Page } from '@ocr/shared';
import { Public } from '../../pipeline/decorators';
import { AgentReviewService } from './application/agent-review.service';
import type {
  AgentReviewDetailProps,
  AgentReviewRun,
} from './domain/agent-review-run.entity';
import type { AgentReviewMetrics } from './domain/agent-review.repository';
import { AgentReviewIdParamDto } from './dto/agent-review-id-param.dto';
import { AgentReviewQueryDto } from './dto/agent-review-query.dto';
import {
  AgentReviewDetailResponseDto,
  AgentReviewMetricsResponseDto,
  AgentReviewPageResponseDto,
  AgentReviewRunResponseDto,
} from './dto/agent-review-response.dto';
import { CreateAgentReviewDto } from './dto/create-agent-review.dto';

/** Mastra Agent 评审接入层：只负责入队、查询与取消，长耗时评审交由独立 Worker 异步执行。 */
@ApiTags('agent-reviews')
@Controller('agent-reviews')
export class AgentReviewController {
  constructor(private readonly service: AgentReviewService) {}

  @Public()
  @Get()
  @ApiOperation({
    operationId: 'listAgentReviews',
    summary: '分页查询 Mastra 评审任务列表',
  })
  @ApiOkResponse({ type: AgentReviewPageResponseDto })
  list(@Query() query: AgentReviewQueryDto): Promise<Page<AgentReviewRun>> {
    return this.service.list(query);
  }

  @Public()
  @Get('metrics')
  @ApiOperation({
    operationId: 'getAgentReviewMetrics',
    summary: '汇总 Mastra 影子与主审运行指标，支撑切流决策',
  })
  @ApiOkResponse({ type: AgentReviewMetricsResponseDto })
  metrics(): Promise<AgentReviewMetrics> {
    return this.service.getMetrics();
  }

  @Public()
  @Get(':id')
  @ApiOperation({
    operationId: 'getAgentReview',
    summary: '查询 Mastra 评审任务详情与结构化 Findings',
  })
  @ApiOkResponse({ type: AgentReviewDetailResponseDto })
  get(@Param() params: AgentReviewIdParamDto): Promise<AgentReviewDetailProps> {
    return this.service.getDetail(params.id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    operationId: 'createAgentReview',
    summary: '入队一条 Mastra 异步代码评审任务',
  })
  @ApiCreatedResponse({ type: AgentReviewRunResponseDto })
  create(@Body() body: CreateAgentReviewDto): Promise<AgentReviewRun> {
    return this.service.enqueue(body);
  }

  @Post(':id/cancel')
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    operationId: 'cancelAgentReview',
    summary: '取消排队中的 Mastra 评审任务',
  })
  @ApiOkResponse({ type: AgentReviewRunResponseDto })
  cancel(@Param() params: AgentReviewIdParamDto): Promise<AgentReviewRun> {
    return this.service.cancel(params.id);
  }
}
