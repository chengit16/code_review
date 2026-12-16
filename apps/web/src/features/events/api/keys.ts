export const eventsKeys = {
  all: ['legacy', 'events'] as const,
  list: () => [...eventsKeys.all, 'list'] as const,
};
