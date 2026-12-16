'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/** 工作台路由段错误边界：局部降级并保留重试与返回出口。 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[dashboard-error]', {
      message: error.message,
      digest: error.digest,
    });
  }, [error]);

  return (
    <section className="space-y-4 rounded-xl border border-border bg-surface p-6">
      <h2 className="text-lg font-semibold">当前模块加载异常</h2>
      <p className="text-sm text-muted" role="alert">
        请重试加载，或返回首页切换其他页面。
      </p>
      <div className="flex items-center gap-3">
        <Button onClick={reset} size="sm">
          重试
        </Button>
        <Link
          className="text-sm font-medium text-accent hover:underline"
          href="/"
        >
          返回首页
        </Link>
      </div>
    </section>
  );
}
