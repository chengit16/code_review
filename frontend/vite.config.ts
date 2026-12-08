/** @description 前端构建与本机 FastAPI 代理配置。 */

import react from "@vitejs/plugin-react";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), {
    name: "static-gzip",
    apply: "build",
    enforce: "post",
    async writeBundle(options, bundle) {
      if (!options.dir) return;
      for (const name of Object.keys(bundle)) {
        if (!/\.(js|css)$/.test(name)) continue;
        const path = join(options.dir, name);
        await writeFile(`${path}.gz`, gzipSync(await readFile(path), { level: 9 }));
      }
    },
  }],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/antd/") || id.includes("/@ant-design/") || id.includes("/rc-")) return "vendor-antd";
          if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/react-router")) return "vendor-react";
          if (id.includes("/@tanstack/") || id.includes("/lucide-react/") || id.includes("/dayjs/")) return "vendor-utils";
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8781" },
  },
});
