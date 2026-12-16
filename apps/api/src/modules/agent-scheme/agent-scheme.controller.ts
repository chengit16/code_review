import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Page } from '@ocr/shared';
import { Public } from '../../pipeline/decorators';
import { AgentSchemeService } from './application/agent-scheme.service';
import type { AgentScheme } from './domain/agent-scheme.entity';
import { AgentSchemeIdParamDto } from './dto/agent-scheme-id-param.dto';
import { AgentSchemeQueryDto } from './dto/agent-scheme-query.dto';
import {
  AgentSchemePageResponseDto,
  AgentSchemeResponseDto,
} from './dto/agent-scheme-response.dto';
import { CreateAgentSchemeDto } from './dto/create-agent-scheme.dto';
import { UpdateAgentSchemeDto } from './dto/update-agent-scheme.dto';

/** Mastra 评审方案控制面接入层。 */
@ApiTags('agent-schemes')
@Controller('agent-schemes')
export class AgentSchemeController {
  constructor(private readonly service: AgentSchemeService) {}

  @Public()
  @Get()
  @ApiOperation({
    operationId: 'listAgentSchemes',
    summary: '分页查询 Mastra 评审方案',
  })
  @ApiOkResponse({ type: AgentSchemePageResponseDto })
  list(@Query() query: AgentSchemeQueryDto): Promise<Page<AgentScheme>> {
    return this.service.list(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({
    operationId: 'getAgentScheme',
    summary: '查询单个 Mastra 评审方案详情',
  })
  @ApiOkResponse({ type: AgentSchemeResponseDto })
  get(@Param() params: AgentSchemeIdParamDto): Promise<AgentScheme> {
    return this.service.get(params.id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    operationId: 'createAgentScheme',
    summary: '创建 Mastra 评审方案',
  })
  @ApiCreatedResponse({ type: AgentSchemeResponseDto })
  create(@Body() body: CreateAgentSchemeDto): Promise<AgentScheme> {
    return this.service.create(body);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({
    operationId: 'updateAgentScheme',
    summary: '更新 Mastra 评审方案',
  })
  @ApiOkResponse({ type: AgentSchemeResponseDto })
  update(
    @Param() params: AgentSchemeIdParamDto,
    @Body() body: UpdateAgentSchemeDto,
  ): Promise<AgentScheme> {
    return this.service.update(params.id, body);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({
    operationId: 'deleteAgentScheme',
    summary: '软删除 Mastra 评审方案',
  })
  @ApiNoContentResponse()
  @HttpCode(204)
  async remove(@Param() params: AgentSchemeIdParamDto): Promise<void> {
    await this.service.remove(params.id);
  }
}
