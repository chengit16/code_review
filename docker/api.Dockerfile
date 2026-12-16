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

# 生成的项目可能没有 lockfile，这里整包复制后按需安装（首次会生成锁文件）
FROM base AS deps
COPY . .
RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install --no-frozen-lockfile; fi

FROM deps AS build
RUN pnpm --filter @ocr/api run generate \
 && pnpm exec turbo run build --filter @ocr/api

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/prisma apps/api/prisma
COPY apps/api/prisma.config.ts apps/api/prisma.config.ts
# 复用构建阶段生成的锁文件，运行期只装 api 与 shared 的生产依赖
COPY --from=build /app/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile --prod --ignore-scripts \
      --filter @ocr/api --filter @ocr/shared
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
WORKDIR /app/apps/api
USER node
EXPOSE 3011
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT ?? 3011) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist/main.js"]
