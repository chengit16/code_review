export const systemSettingsKeys = {
  all: ['system-settings'] as const,
  models: () => ['system-settings', 'models'] as const,
  modelUsage: () => ['system-settings', 'model-usage'] as const,
  feishu: () => ['system-settings', 'feishu'] as const,
  connectionChecks: () => ['system-settings', 'connection-checks'] as const,
  feedbackConfig: () => ['system-settings', 'feedback-config'] as const,
  authMode: () => ['system-settings', 'auth-mode'] as const,
  authUsers: () => ['system-settings', 'auth-users'] as const,
  authLdap: () => ['system-settings', 'auth-ldap'] as const,
};
