import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">{'OpenCodeReview'}</h1>
      <p className="text-sm text-muted">
        Next.js App Router 骨架。页面在服务端组装，交互组件在叶子声明 use
        client。
      </p>
      <p>
        <Link
          className="text-sm font-medium text-accent hover:underline"
          href="/notes"
        >
          查看示例：笔记
        </Link>
      </p>
    </main>
  );
}
