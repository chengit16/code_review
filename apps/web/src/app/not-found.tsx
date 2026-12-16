import Link from 'next/link';

/** 404 页面：给出明确出口，不留空白页。 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-bold tracking-tight">页面不存在</h1>
      <p className="text-sm text-muted">链接可能已失效，或地址拼写有误。</p>
      <p>
        <Link
          className="text-sm font-medium text-accent hover:underline"
          href="/"
        >
          返回首页
        </Link>
      </p>
    </main>
  );
}
