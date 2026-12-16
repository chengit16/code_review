import { Module } from '@nestjs/common';
import { AuditEventService } from './application/audit-event.service';
import { AuditEventController } from './audit-event.controller';
import { AUDIT_EVENT_REPOSITORY } from './domain/audit-event.repository';
import { AuditEventPrismaRepository } from './infrastructure/audit-event.prisma.repository';

@Module({
  controllers: [AuditEventController],
  providers: [
    AuditEventService,
    {
      provide: AUDIT_EVENT_REPOSITORY,
      useClass: AuditEventPrismaRepository,
    },
  ],
  exports: [AuditEventService],
})
export class AuditEventModule {}
