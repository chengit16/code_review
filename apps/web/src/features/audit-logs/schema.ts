import { z } from 'zod';

export const legacyAuditItemSchema = z
  .object({
    id: z.coerce.number().optional(),
    actor: z.string().nullable().optional(),
    action: z.string().optional(),
    target: z.string().nullable().optional(),
    method: z.string().nullable().optional(),
    path: z.string().nullable().optional(),
    status_code: z.number().nullable().optional(),
    created_at: z.string().optional(),
  })
  .passthrough();

export const legacyAuditResponseSchema = z.union([
  z.array(legacyAuditItemSchema).transform((items) => ({
    items,
    total: items.length,
  })),
  z.object({
    items: z.array(legacyAuditItemSchema).default([]),
    total: z.number().default(0),
  }),
]);

export const configRevisionItemSchema = z
  .object({
    id: z.coerce.number(),
    object_id: z.coerce.number().optional(),
    kind: z.string().optional(),
    action: z.string().default(''),
    actor: z.string().default(''),
    created_at: z.string().default(''),
    restorable: z.boolean().optional(),
    changes: z
      .array(
        z.object({
          field: z.string(),
          secret: z.boolean().optional(),
          before: z.unknown(),
          after: z.unknown(),
        }),
      )
      .default([]),
  })
  .passthrough();

export const configHistoryResponseSchema = z.object({
  items: z.array(configRevisionItemSchema).default([]),
  total: z.number().default(0),
});
