export const usersKeys = {
  all: ['legacy', 'users'] as const,
  mode: () => [...usersKeys.all, 'mode'] as const,
  list: () => [...usersKeys.all, 'list'] as const,
  ldap: () => [...usersKeys.all, 'ldap'] as const,
};
