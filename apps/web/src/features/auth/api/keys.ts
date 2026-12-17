export const authKeys = {
  all: ['legacy', 'auth'] as const,
  me: () => [...authKeys.all, 'me'] as const,
};
