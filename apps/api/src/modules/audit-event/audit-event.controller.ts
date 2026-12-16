import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Page } from '@ocr/shared';
import { Public } from '../../pipeline/decorators';
import { AuditEventService } from './application/audit-event.service';
import type { AuditEvent } from './domain/audit-event.entity';
import { AuditEventQueryDto } from './dto/audit-event-query.dto';
import { AuditEventPageResponseDto } from './dto/audit-event-response.dto';

/** v2 控制面审计事件只读查询接入层。 */
@ApiTags('audit-events')
@Controller('audit-events')
export class AuditEventController {
  constructor(private readonly service: AuditEventService) {}

  @Public()
  @Get()
  @ApiOperation({
    operationId: 'listAuditEvents',
    summary: '分页查询 v2 控制面持久化审计记录',
  })
  @ApiOkResponse({ type: AuditEventPageResponseDto })
  list(@Query() query: AuditEventQueryDto): Promise<Page<AuditEvent>> {
    return this.service.list(query);
  }
}
