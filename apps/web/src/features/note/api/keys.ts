/** query key 就近定义，不建全局 registry。 */
export const noteKeys = {
  list: () => ['notes', 'list'] as const,
};
