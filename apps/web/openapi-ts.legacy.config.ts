import { defineConfig } from '@hey-api/openapi-ts';

// 过渡期存量契约管线：从仓库根 OpenAPI 快照生成强类型客户端，不入 git。
export default defineConfig({
  input: process.env.LEGACY_OPENAPI_INPUT ?? '../../docs/openapi.json',
  output: { path: 'src/lib/legacy-api-client', module: { extension: null } },
  plugins: ['@hey-api/client-fetch'],
});
