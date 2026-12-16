'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import { activateModelProfileApiModelProfilesProfileIdActivatePost } from '@/lib/legacy-api-client';
import { systemSettingsKeys } from './keys';

export function useActivateModelProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (profileId: number) => {
      const { data, error } =
        await activateModelProfileApiModelProfilesProfileIdActivatePost({
          client: legacyApiClient,
          path: { profile_id: profileId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: systemSettingsKeys.models() });
    },
  });
}
