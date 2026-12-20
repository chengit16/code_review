import { z } from 'zod';

const flexBool = z
  .union([z.boolean(), z.number()])
  .transform(Boolean)
  .nullish();

export const legacyAuditItemSchema = z
  .object({
    id: z.coerce.number().nullish(),
    actor: z.string().nullish(),
    actor_name: z.string().nullish(),
    actor_role: z.string().nullish(),
    client_ip: z.string().nullish(),
    category_label: z.string().nullish(),
    action: z.string().nullish(),
    action_label: z.string().nullish(),
    object_type: z.string().nullish(),
    object_type_label: z.string().nullish(),
    object_id: z.union([z.string(), z.number()]).nullish(),
    summary: z.string().nullish(),
    target_path: z.string().nullish(),
    outcome: z.string().nullish(),
    target: z.string().nullish(),
    method: z.string().nullish(),
    path: z.string().nullish(),
    status_code: z.number().nullish(),
    created_at: z.string().nullish(),
  })
  .passthrough();

export const legacyAuditResponseSchema = z.union([
  z.array(legacyAuditItemSchema).transform((items) => ({
    items,
    total: items.length,
    actors: [],
  })),
  z
    .object({
      items: z.array(legacyAuditItemSchema).default([]),
      actors: z.array(z.string()).default([]),
      total: z
        .number()
        .nullish()
        .transform((v) => v ?? 0),
    })
    .passthrough(),
]);

export const configRevisionItemSchema = z
  .object({
    id: z.coerce.number(),
    object_id: z.coerce.number().nullish(),
    kind: z.string().nullish(),
    action: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    actor: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    created_at: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
    restorable: flexBool,
    changes: z
      .array(
        z.object({
          field: z.string(),
          secret: flexBool,
          before: z.unknown(),
          after: z.unknown(),
        }),
      )
      .nullish()
      .transform((v) => v ?? []),
  })
  .passthrough();

export const configHistoryResponseSchema = z
  .object({
    items: z.array(configRevisionItemSchema).default([]),
    total: z
      .number()
      .nullish()
      .transform((v) => v ?? 0),
  })
  .passthrough();
