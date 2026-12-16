import { defineConfig } from '@hey-api/openapi-ts';

// 契约管线：workspace 下唯一由 apps/api 经 pnpm sync:contract 导出 ./openapi/api.json。
// 产物 src/lib/api-client 不入 git，dev / build / typecheck 前生成。
export default defineConfig({
  input: process.env.OPENAPI_INPUT ?? './openapi/api.json',
  output: { path: 'src/lib/api-client', module: { extension: null } },
  plugins: ['@hey-api/client-fetch'],
});
