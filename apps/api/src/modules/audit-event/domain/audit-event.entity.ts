export interface AuditEventProps {
  id: string;
  requestId: string;
  actorId: string | null;
  method: string;
  path: string;
  statusCode: number;
  ip: string | null;
  durationMs: number;
  createdAt: Date;
}

/** v2 控制面审计事件实体（只追加、不可篡改）。 */
export class AuditEvent {
  private constructor(private readonly props: AuditEventProps) {}

  static create(
    input: Omit<AuditEventProps, 'createdAt'> & { now: Date },
  ): AuditEvent {
    return new AuditEvent({
      id: input.id,
      requestId: input.requestId,
      actorId: input.actorId,
      method: input.method.toUpperCase(),
      path: input.path.slice(0, 500),
      statusCode: input.statusCode,
      ip: input.ip,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      createdAt: input.now,
    });
  }

  static restore(props: AuditEventProps): AuditEvent {
    return new AuditEvent({ ...props });
  }

  toJSON(): AuditEventProps {
    return { ...this.props };
  }
}
