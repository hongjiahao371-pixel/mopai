import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// 单独的测试配置：跟 vite.config.ts 分开，避免 test 字段干扰生产构建。
// styleimport 依赖 DOMParser，用 jsdom 环境提供。
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
})
