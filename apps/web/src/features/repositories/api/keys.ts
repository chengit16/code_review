export const repositoriesKeys = {
  all: ['repositories'] as const,
  list: () => ['repositories', 'list'] as const,
  readiness: () => ['repositories', 'readiness'] as const,
  serviceAddresses: () => ['repositories', 'service-addresses'] as const,
  effective: (id: number) => ['repositories', 'effective', String(id)] as const,
  limits: (id: number) => ['repositories', 'limits', String(id)] as const,
  premerge: (id: number) => ['repositories', 'premerge', String(id)] as const,
  gitlabGate: (id: number) =>
    ['repositories', 'gitlab-gate', String(id)] as const,
  gitlabPublication: (id: number) =>
    ['repositories', 'gitlab-publication', String(id)] as const,
  agentSettings: (id: number) =>
    ['repositories', 'agent-settings', String(id)] as const,
  connectionChecks: (id: number) =>
    ['repositories', 'connection-checks', String(id)] as const,
};
