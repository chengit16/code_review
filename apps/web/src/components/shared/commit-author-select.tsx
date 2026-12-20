'use client';

import { useQuery } from '@tanstack/react-query';
import { legacyApiClient } from '@/lib/legacy-api';
import { reviewAuthorsApiReviewAuthorsGet } from '@/lib/legacy-api-client';
import { cn } from '@/lib/utils';

export interface CommitAuthorSelectProps {
  scope: 'tasks' | 'findings';
  repositoryId: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

/** 在线 Git 提交人筛选下拉（由服务端按完整集合返回，与 8781 一致）。 */
export function CommitAuthorSelect({
  scope,
  repositoryId,
  value,
  onChange,
  disabled = false,
  className,
}: CommitAuthorSelectProps) {
  const parsedRepo =
    repositoryId.length > 0 && /^\d+$/.test(repositoryId)
      ? Number(repositoryId)
      : undefined;

  const query = useQuery({
    queryKey: ['shared', 'review-authors', scope, repositoryId],
    queryFn: async () => {
      const { data, error } = await reviewAuthorsApiReviewAuthorsGet({
        client: legacyApiClient,
        query: {
          scope,
          ...(parsedRepo === undefined ? {} : { repository_id: parsedRepo }),
        },
      });
      if (error !== undefined || !Array.isArray(data)) return [];
      return data.filter((item): item is string => typeof item === 'string');
    },
    staleTime: 30_000,
    retry: false,
  });

  const authors = query.data ?? [];

  return (
    <select
      aria-label="提交人"
      className={cn(
        'h-9 rounded-lg border border-input bg-surface px-2.5 text-xs text-foreground outline-none focus:border-accent',
        className,
      )}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      value={value}
    >
      <option value="">全部提交人</option>
      {value && !authors.includes(value) ? (
        <option value={value}>{value}</option>
      ) : null}
      {authors.map((author) => (
        <option key={author} value={author}>
          {author}
        </option>
      ))}
    </select>
  );
}
