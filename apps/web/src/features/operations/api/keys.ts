export const operationsKeys = {
  all: ['operations'] as const,
  overview: () => ['operations', 'overview'] as const,
  performance: (window: '24h' | '7d' | '30d') =>
    ['operations', 'performance', window] as const,
  alerts: () => ['operations', 'alerts'] as const,
  scheduler: () => ['operations', 'scheduler'] as const,
  maintenancePreview: () => ['operations', 'maintenance-preview'] as const,
  reconciliation: () => ['operations', 'reconciliation'] as const,
  serviceAddresses: () => ['operations', 'service-addresses'] as const,
  notificationTargets: () => ['operations', 'notification-targets'] as const,
};
