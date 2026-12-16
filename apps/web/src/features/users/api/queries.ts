import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  getLdapSettingsApiAuthLdapGet,
  listUsersApiAuthUsersGet,
  modeApiAuthModeGet,
} from '@/lib/legacy-api-client';
import { userListSchema } from '../schema';
import { usersKeys } from './keys';

export const authModeQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: usersKeys.mode(),
    queryFn: async () => {
      const { data, error } = await modeApiAuthModeGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('鉴权模式响应为空');
      }
      return data;
    },
    retry: false,
  });

export const usersListQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: usersKeys.list(),
    queryFn: async () => {
      const { data, error } = await listUsersApiAuthUsersGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('用户列表响应为空');
      }
      return userListSchema.parse(data);
    },
    retry: false,
  });

export const ldapSettingsQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: usersKeys.ldap(),
    queryFn: async () => {
      const { data, error } = await getLdapSettingsApiAuthLdapGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('LDAP 配置响应为空');
      }
      return data;
    },
    retry: false,
  });
