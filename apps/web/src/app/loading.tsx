/** 路由级加载态：慢请求时先给可见反馈。 */
export default function Loading() {
  return (
    <main className="page">
      <p className="muted" role="status">
        加载中…
      </p>
    </main>
  );
}
