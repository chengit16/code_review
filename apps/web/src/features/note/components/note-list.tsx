'use client';

import { useQuery } from '@tanstack/react-query';
import { parseProblemDetails } from '@/lib/api';
import { noteListQuery } from '../api/queries';

/** 笔记列表：消费 RSC 水合后的缓存，同时保留客户端错误与空态兜底。 */
export function NoteList() {
  const { data, error, isPending } = useQuery(noteListQuery());

  if (isPending) {
    return <p className="text-sm text-muted">正在加载笔记...</p>;
  }

  if (error !== null) {
    const parsed = parseProblemDetails(error);
    return (
      <p
        className="rounded-lg border border-border bg-surface p-4 text-sm text-danger"
        role="alert"
      >
        {parsed.message}
      </p>
    );
  }

  const items = data?.items ?? [];
  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-surface p-6 text-sm text-muted">
        还没有笔记。
      </p>
    );
  }

  return (
    <ul className="grid gap-3">
      {items.map((note) => (
        <li
          className="rounded-lg border border-border bg-surface p-5"
          key={note.id}
        >
          <strong className="block text-base font-semibold">
            {note.title}
          </strong>
          {note.body ? (
            <p className="mt-1 text-sm text-muted">{note.body}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
