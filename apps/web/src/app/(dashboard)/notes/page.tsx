import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import Link from 'next/link';
import { noteListQuery } from '@/features/note/api/queries';
import { NoteList } from '@/features/note/components/note-list';
import { createQueryClient } from '@/lib/query/client';

export const dynamic = 'force-dynamic';

export default async function NotesPage() {
  const queryClient = createQueryClient();
  try {
    await queryClient.prefetchQuery(noteListQuery());
  } catch {
    // 预取失败时交由客户端 NoteList 展示统一错误态，不打断整页渲染。
  }

  return (
    <main className="space-y-4">
      <p>
        <Link className="text-sm text-accent hover:underline" href="/">
          返回
        </Link>
      </p>
      <h1 className="text-2xl font-bold tracking-tight">笔记</h1>
      <p className="text-sm text-muted">
        示例写接口需要登录；本页只展示公开读取。
      </p>
      <HydrationBoundary state={dehydrate(queryClient)}>
        <NoteList />
      </HydrationBoundary>
    </main>
  );
}
