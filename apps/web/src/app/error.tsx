'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/** 路由级错误边界：渲染失败时记录 digest 并给出重试入口，不白屏。 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // 统一错误上报入口：生产环境可替换为监控 SDK
    console.error('[error-boundary]', {
      message: error.message,
      digest: error.digest,
    });
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-bold tracking-tight">页面加载失败</h1>
      <p className="text-sm text-muted" role="alert">
        可以重试当前操作，或先回到首页继续浏览。
      </p>
      <div className="flex items-center gap-3">
        <Button onClick={reset}>重试</Button>
        <Link
          className="text-sm font-medium text-accent hover:underline"
          href="/"
        >
          返回首页
        </Link>
      </div>
    </main>
  );
}
