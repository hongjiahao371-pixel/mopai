import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
import { handleArticleFetch } from './server/handler.mjs'

// 开发模式直接复用生产同款抓取 handler，npm run dev 一个命令即可用
const articleProxy = (): Plugin => ({
  name: 'mopai-article-proxy',
  configureServer(server) {
    server.middlewares.use('/api/article', handleArticleFetch)
  },
})

// inspectAttr 是开发期 React 组件检视工具，只在 dev 用，生产构建剥离。
const devOnlyPlugins = (): Plugin[] => [inspectAttr()]

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: './',
  plugins: command === 'serve' ? [articleProxy(), ...devOnlyPlugins(), react()] : [react()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // 主包拆分后约 540KB（gzip 184KB），属合理范围；超过才告警的阈值放到 600KB，
    // 避免每次构建刷噪音（真正的懒加载块 docx 已单独拆出）。
    chunkSizeWarningLimit: 600,
    // 拆分大块 vendor，降低单 chunk 体积、改善首屏与缓存命中。
    // docx 相关（mammoth/turndown）由 useDocxImport 的动态 import 自动成块，这里不重复指定。
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router'],
          'radix-ui': ['@radix-ui/react-dialog', '@radix-ui/react-popover', '@radix-ui/react-tabs'],
        },
      },
    },
  },
}));
