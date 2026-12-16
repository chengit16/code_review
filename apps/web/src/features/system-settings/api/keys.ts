export const systemSettingsKeys = {
  all: ['system-settings'] as const,
  models: () => ['system-settings', 'models'] as const,
  notifications: () => ['system-settings', 'notifications'] as const,
  rules: () => ['system-settings', 'rules'] as const,
};
