import { queryOptions } from '@tanstack/react-query';
import { type LegacyClient, legacyApiClient } from '@/lib/legacy-api';
import {
  listModelProfilesApiModelProfilesGet,
  listNotificationTargetsApiNotificationTargetsGet,
  listReviewRulesApiReviewRulesGet,
} from '@/lib/legacy-api-client';
import {
  modelProfileListSchema,
  notificationTargetListSchema,
  reviewRuleListSchema,
} from '../schema';
import { systemSettingsKeys } from './keys';

export const modelProfilesQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.models(),
    queryFn: async () => {
      const { data, error } = await listModelProfilesApiModelProfilesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('模型档案响应为空');
      }
      return modelProfileListSchema.parse(data);
    },
    retry: false,
  });

export const notificationTargetsQuery = (
  client: LegacyClient = legacyApiClient,
) =>
  queryOptions({
    queryKey: systemSettingsKeys.notifications(),
    queryFn: async () => {
      const { data, error } =
        await listNotificationTargetsApiNotificationTargetsGet({ client });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('通知目标响应为空');
      }
      return notificationTargetListSchema.parse(data);
    },
    retry: false,
  });

export const reviewRulesQuery = (client: LegacyClient = legacyApiClient) =>
  queryOptions({
    queryKey: systemSettingsKeys.rules(),
    queryFn: async () => {
      const { data, error } = await listReviewRulesApiReviewRulesGet({
        client,
      });
      if (error !== undefined || data === undefined) {
        throw error ?? new Error('评审规则响应为空');
      }
      return reviewRuleListSchema.parse(data);
    },
    retry: false,
  });
