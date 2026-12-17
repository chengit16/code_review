import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import { meApiAuthMeGet } from '@/lib/legacy-api-client';
import { authKeys } from './keys';

const sessionIdentitySchema = z
  .object({
    id: z.number().nullable().optional(),
    username: z.string().nullable().optional(),
    role: z.string().optional(),
    auth_source: z.string().nullable().optional(),
  })
  .passthrough();

export type SessionIdentity = z.infer<typeof sessionIdentitySchema>;

export const currentSessionQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: authKeys.me(),
    queryFn: async (): Promise<SessionIdentity | null> => {
      const { data, error } = await meApiAuthMeGet({ client });
      if (error !== undefined || data === undefined) {
        return null;
      }
      return sessionIdentitySchema.parse(data);
    },
    retry: false,
  });
