export type ConfigHistoryKind =
  'repository' | 'notification_target' | 'model_profile';

export const auditLogsKeys = {
  all: ['audit-logs'] as const,
  v2: () => ['audit-logs', 'v2'] as const,
  legacy: () => ['audit-logs', 'legacy'] as const,
  configHistory: (kind: ConfigHistoryKind) =>
    ['audit-logs', 'config-history', kind] as const,
};
