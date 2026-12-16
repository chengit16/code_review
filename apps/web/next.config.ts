import type { NextConfig } from 'next';

const legacyApiOrigin = (
  process.env.LEGACY_API_INTERNAL_URL ??
  (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:8000')
).replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // 容器运行：产物自带最小 node_modules，镜像只拷 standalone
  output: 'standalone',
  // monorepo 由 workspace 的镜像指定 tracing 根；单包构建不设置
  ...(process.env.NEXT_TRACING_ROOT === undefined
    ? {}
    : { outputFileTracingRoot: process.env.NEXT_TRACING_ROOT }),
  async rewrites() {
    if (legacyApiOrigin.length === 0) return [];
    // 混合过渡期同域代理：透传 Session Cookie 访问存量 Python FastAPI
    return [
      {
        source: '/legacy-api/:path*',
        destination: `${legacyApiOrigin}/:path*`,
      },
    ];
  },
};

export default nextConfig;
