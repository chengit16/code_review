'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { legacyApiClient, legacyUploadBinary } from '@/lib/legacy-api';
import {
  advanceProgressApiFeedbackIssueIdProgressPost,
  createIssueApiFeedbackPost,
  type FeedbackCommentRequest,
  type FeedbackCreateRequest,
  type FeedbackProgressRequest,
  type FeedbackReviewRequest,
  postCommentApiFeedbackIssueIdCommentsPost,
  retryAutomationApiFeedbackIssueIdAutomationRetryPost,
  reviewIssueApiFeedbackIssueIdReviewPost,
} from '@/lib/legacy-api-client';
import { feedbackKeys } from './keys';

export function useCreateFeedbackIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: FeedbackCreateRequest) => {
      const { data, error } = await createIssueApiFeedbackPost({
        client: legacyApiClient,
        body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.all });
    },
  });
}

export function useUploadFeedbackAttachment() {
  return useMutation({
    mutationFn: async (input: File | { file: File; signal?: AbortSignal }) => {
      const file = input instanceof File ? input : input.file;
      const signal = input instanceof File ? undefined : input.signal;
      const data = await legacyUploadBinary<{
        id: number;
        original_name?: string;
        filename?: string;
        size?: number;
      }>('/api/feedback/attachments', file, signal);
      return {
        ...data,
        filename: data.original_name ?? data.filename ?? file.name,
      };
    },
  });
}

export function useReviewFeedbackIssue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      issueId: number;
      body: FeedbackReviewRequest;
    }) => {
      const { data, error } = await reviewIssueApiFeedbackIssueIdReviewPost({
        client: legacyApiClient,
        path: { issue_id: input.issueId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.all });
      void queryClient.invalidateQueries({
        queryKey: feedbackKeys.detail(input.issueId),
      });
    },
  });
}

export function useAdvanceFeedbackProgress() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      issueId: number;
      body: FeedbackProgressRequest;
    }) => {
      const { data, error } =
        await advanceProgressApiFeedbackIssueIdProgressPost({
          client: legacyApiClient,
          path: { issue_id: input.issueId },
          body: input.body,
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.all });
      void queryClient.invalidateQueries({
        queryKey: feedbackKeys.detail(input.issueId),
      });
    },
  });
}

export function usePostFeedbackComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      issueId: number;
      body: FeedbackCommentRequest;
    }) => {
      const { data, error } = await postCommentApiFeedbackIssueIdCommentsPost({
        client: legacyApiClient,
        path: { issue_id: input.issueId },
        body: input.body,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({
        queryKey: feedbackKeys.detail(input.issueId),
      });
    },
  });
}

export function useRetryFeedbackAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (issueId: number) => {
      const { data, error } =
        await retryAutomationApiFeedbackIssueIdAutomationRetryPost({
          client: legacyApiClient,
          path: { issue_id: issueId },
        });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: (_data, issueId) => {
      void queryClient.invalidateQueries({
        queryKey: feedbackKeys.detail(issueId),
      });
    },
  });
}
