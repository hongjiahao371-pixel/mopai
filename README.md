# 墨排 (Mopai)

> Markdown → 公众号排版 · 纯前端 · 本地存储 · 所见即所得

一个为公众号写作者做的工具。左边写 Markdown，右边实时看排好的样子，一键复制到公众号后台粘贴即可。**所有数据都存在你自己的浏览器里**，服务器不存任何东西。

## 它能做什么

- **8 套内置排版风格** — 经典绿、极简黑、国风朱砂、商务蓝、活力橘、清新竹、梦幻紫、文艺拿铁
- **基于当前风格换色保存** — 喜欢骨架不喜欢颜色，挑个新主色就成新预设
- **排版微调** — 正文字号、行距、段距，三个滑块调到你舒服为止
- **中英自动加空格**（盘古之白）— 不用手动补了
- **Word 一键导入** — `.docx` 直接拖进来，自动识别标题、加粗、列表、引用和图片
- **图片三种复制模式**：
  - 默认：贴到公众号后台兼容性最好
  - 不带图（占位框）：配图多时粘贴不卡
  - 流畅优先：图片再压一档，微信逐张上传更快
- **图片 zip 导出** — 文件名和占位框编号一一对应，方便在公众号后台对号上传
- **草稿自动保存** — 500ms 防抖落盘，刷新不丢
- **断网也能用** — 纯静态站点，构建产物只有 HTML + 一份 JS + 一份 CSS

## 快速开始

```bash
npm install
npm run dev      # 本地开发，默认 http://localhost:3000
npm run build    # 生产构建，产物在 dist/
npm run preview  # 预览构建产物
npm run lint     # ESLint
```

## 部署

详见 [部署说明.md](./部署说明.md)。三种方案任选：

- **群晖 Web Station**（推荐，DSM 7）— 静态文件丢 `web/` 文件夹即可
- **GitHub Pages**（免费公网）
- **Vercel / Netlify**（零配置）

## 技术栈

- React 19 + TypeScript
- Vite 7
- markdown-it（Markdown 渲染）
- mammoth（.docx 解析）
- turndown（HTML → Markdown 反向）
- shadcn/ui（Radix UI + Tailwind）
- IndexedDB 存导入的图片，localStorage 存草稿和预设

## 项目结构

```
src/
├── App.tsx                  # 路由入口
├── main.tsx
├── components/ui/           # shadcn 基础组件
├── hooks/                   # 业务 hooks（每个关注点一个）
│   ├── useDraft.ts          #   草稿状态 + 自动保存
│   ├── useImageMap.ts       #   docx 导入图片的内存 + IDB 映射
│   ├── usePresetState.ts    #   预设 + 微调 + 自定义
│   ├── useDocxImport.ts     #   Word 导入流程
│   └── useCopyStrategies.ts #   三种复制 + 图片 zip 导出
├── lib/
│   ├── md2html.ts           # 核心：Markdown → 全内联样式 HTML
│   ├── themes.ts            # 配色 + 排版骨架
│   ├── docx.ts              # docx 解析 + 图片压缩
│   ├── imagedb.ts           # IndexedDB 封装
│   ├── presets.ts           # localStorage 持久化
│   └── sample.ts            # 示例 Markdown
├── pages/Home.tsx           # 编辑器主页（接线面板）
└── sections/
    ├── Toolbar.tsx          # 顶部工具栏
    ├── EditorPane.tsx       # 左侧 Markdown 编辑区
    └── PreviewPane.tsx      # 右侧公众号样式预览
```

## 关键设计

**所有样式全部内联到 `style=""` 属性。** 公众号后台会剥掉 `<style>` 和 class，所以这是唯一靠谱的方案。

**配色和排版骨架解耦。** 一套预设 = 一份配色（4 个颜色）+ 一份排版骨架（标题/引用/加粗的画法）。8 套预设只填配置，渲染逻辑只写一次。

**图片用占位符 + 映射表。** 导入 Word 抽出的图片用 `img://N` 引用，base64 单独存 IndexedDB。这样编辑器里看到的还是干净的 Markdown，不被超长 base64 刷屏。

**三种复制模式不是炫技，是真场景。** 默认走 `execCommand('copy')` 在公众号后台兼容性最好；ClipboardItem 在某些浏览器 / 安全上下文下会失败。配图多时用"不带图复制"避免粘贴卡顿；想要图又怕慢用"流畅优先"再压一档。

## 许可

[MIT](./LICENSE)
