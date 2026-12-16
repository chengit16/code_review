import { Injectable } from '@nestjs/common';
import type { Page } from '@ocr/shared';
import { PrismaService } from '../../../platform/prisma';
import { AuditEvent } from '../domain/audit-event.entity';
import type {
  AuditEventListFilter,
  AuditEventRepository,
} from '../domain/audit-event.repository';

@Injectable()
export class AuditEventPrismaRepository implements AuditEventRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(filter: AuditEventListFilter): Promise<Page<AuditEvent>> {
    const where = {
      ...(filter.actorId === undefined ? {} : { actorId: filter.actorId }),
      ...(filter.method === undefined
        ? {}
        : { method: filter.method.toUpperCase() }),
    };

    const [rows, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      this.prisma.auditEvent.count({ where }),
    ]);

    return {
      items: rows.map((row) => AuditEvent.restore(row)),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
    };
  }

  async append(event: AuditEvent): Promise<AuditEvent> {
    const data = event.toJSON();
    const created = await this.prisma.auditEvent.create({
      data: {
        id: data.id,
        requestId: data.requestId,
        actorId: data.actorId,
        method: data.method,
        path: data.path,
        statusCode: data.statusCode,
        ip: data.ip,
        durationMs: data.durationMs,
      },
    });
    return AuditEvent.restore(created);
  }
}
