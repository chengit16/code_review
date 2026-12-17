import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { QueryProvider } from '@/lib/query/provider';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: 'CR 管理台 · OpenCodeReview',
  description: 'OpenCodeReview 代码评审管理台（混合演进底座）',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
