'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import {
  deleteGlobalReviewRuleApiReviewRulesGlobalDelete,
  deleteRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdDelete,
  enqueueRulePreviewApiRepositoriesRepositoryIdRulePreviewsPost,
  putGlobalReviewRuleApiReviewRulesGlobalPut,
  putRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdPut,
  restoreGlobalRuleApiReviewRulesGlobalRevisionsRevisionIdRestorePost,
  restoreRepositoryRuleApiReviewRulesRepositoriesRepositoryIdRevisionsRevisionIdRestorePost,
  type ReviewRuleDocument,
} from '@/lib/legacy-api-client';
import { reviewRulesKeys } from './keys';

export function useSaveReviewRulesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number | null;
      body: ReviewRuleDocument;
    }) => {
      const { data, error } =
        input.repositoryId === null
          ? await putGlobalReviewRuleApiReviewRulesGlobalPut({
              client: legacyApiClient,
              body: input.body,
            })
          : await putRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdPut(
              {
                client: legacyApiClient,
                path: { repository_id: input.repositoryId },
                body: input.body,
              },
            );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewRulesKeys.all });
    },
  });
}

export function useDeleteReviewRulesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (repositoryId: number | null) => {
      const { data, error } =
        repositoryId === null
          ? await deleteGlobalReviewRuleApiReviewRulesGlobalDelete({
              client: legacyApiClient,
            })
          : await deleteRepositoryReviewRuleApiReviewRulesRepositoriesRepositoryIdDelete(
              {
                client: legacyApiClient,
                path: { repository_id: repositoryId },
              },
            );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewRulesKeys.all });
    },
  });
}

export function useRestoreReviewRuleRevisionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      repositoryId: number | null;
      revisionId: number;
    }) => {
      const { data, error } =
        input.repositoryId === null
          ? await restoreGlobalRuleApiReviewRulesGlobalRevisionsRevisionIdRestorePost(
              {
                client: legacyApiClient,
                path: { revision_id: input.revisionId },
              },
            )
          : await restoreRepositoryRuleApiReviewRulesRepositoriesRepositoryIdRevisionsRevisionIdRestorePost(
              {
                client: legacyApiClient,
                path: {
                  repository_id: input.repositoryId,
                  revision_id: input.revisionId,
                },
              },
            );
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reviewRulesKeys.all });
    },
  });
}

export function useEnqueueRulePreviewMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { repositoryId: number; filePath: string }) => {
      const { data, error } =
        await enqueueRulePreviewApiRepositoriesRepositoryIdRulePreviewsPost({
          client: legacyApiClient,
          path: { repository_id: input.repositoryId },
          body: { file_path: input.filePath },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: reviewRulesKeys.previews(input.repositoryId),
      });
    },
  });
}
