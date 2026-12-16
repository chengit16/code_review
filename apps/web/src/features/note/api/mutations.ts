'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { type CreateNoteDto, createNote } from '@/lib/api-client';
import { noteKeys } from './keys';

export function useCreateNote() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (input: CreateNoteDto) => {
      const { data, error } = await createNote({
        body: input,
        client: apiClient,
      });
      if (error !== undefined) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: noteKeys.list() });
      router.refresh();
    },
  });
}
