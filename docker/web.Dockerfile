# 构建上下文是 workspace 根目录
ARG NODE_IMAGE=node:24-alpine
ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG PNPM_VERSION=11.20.0

FROM ${NODE_IMAGE} AS base
ARG NPM_REGISTRY
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV COREPACK_NPM_REGISTRY=$NPM_REGISTRY
WORKDIR /app
# 先放根 package.json：corepack 按 packageManager 选 pnpm 版本
COPY package.json ./
RUN corepack enable \
 && corepack prepare pnpm@$PNPM_VERSION --activate \
 && pnpm config set registry "$NPM_REGISTRY"

FROM base AS deps
COPY . .
RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install --no-frozen-lockfile; fi

FROM deps AS build
# NEXT_PUBLIC_ 在构建期内联进客户端包
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:3011
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3010
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
# monorepo 里 standalone 的 tracing 根指向 workspace 根
ENV NEXT_TRACING_ROOT=/app
RUN DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder pnpm generate \
 && DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder pnpm sync:contract \
 && pnpm exec turbo run build --filter @ocr/web \
 && mkdir -p apps/web/public

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3010
ENV HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3010
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT ?? 3010) + '/api/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "apps/web/server.js"]
