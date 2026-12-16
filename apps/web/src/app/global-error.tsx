'use client';

import { useEffect } from 'react';

/** 根布局失败时的兜底：必须自带 html/body，不依赖外部样式表。 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[global-error]', {
      message: error.message,
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang="zh-CN">
      <body
        style={{
          margin: 0,
          fontFamily: 'system-ui, -apple-system, sans-serif',
          backgroundColor: '#0a0a0a',
          color: '#f5f5f5',
        }}
      >
        <main
          style={{
            margin: '0 auto',
            maxWidth: 560,
            padding: '64px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>
            服务暂时不可用
          </h1>
          <p style={{ margin: 0, fontSize: 14, color: '#a3a3a3' }} role="alert">
            页面在加载基础布局时发生异常。
          </p>
          <div>
            <button
              onClick={reset}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: '#f5f5f5',
                color: '#0a0a0a',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              type="button"
            >
              重试
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
