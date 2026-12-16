import type { Page, PageQuery } from '@ocr/shared';
import type { AuditEvent } from './audit-event.entity';

export const AUDIT_EVENT_REPOSITORY = Symbol('AUDIT_EVENT_REPOSITORY');

export interface AuditEventListFilter extends PageQuery {
  actorId?: string;
  method?: string;
}

export interface AuditEventRepository {
  list(filter: AuditEventListFilter): Promise<Page<AuditEvent>>;
  append(event: AuditEvent): Promise<AuditEvent>;
}
