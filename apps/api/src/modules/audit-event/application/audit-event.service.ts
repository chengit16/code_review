import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Page } from '@ocr/shared';
import { AuditEvent } from '../domain/audit-event.entity';
import {
  AUDIT_EVENT_REPOSITORY,
  type AuditEventListFilter,
  type AuditEventRepository,
} from '../domain/audit-event.repository';

export interface RecordAuditEventInput {
  requestId: string;
  actorId: string | null;
  method: string;
  path: string;
  statusCode: number;
  ip: string | null;
  durationMs: number;
}

@Injectable()
export class AuditEventService {
  constructor(
    @Inject(AUDIT_EVENT_REPOSITORY)
    private readonly repository: AuditEventRepository,
  ) {}

  list(filter: AuditEventListFilter): Promise<Page<AuditEvent>> {
    return this.repository.list(filter);
  }

  async record(input: RecordAuditEventInput): Promise<AuditEvent> {
    const entity = AuditEvent.create({
      id: randomUUID(),
      ...input,
      now: new Date(),
    });
    return this.repository.append(entity);
  }
}
