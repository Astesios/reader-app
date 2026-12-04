# 阅间 · iPhone 阅读器（PWA）

GitHub Pages 托管、本地优先、离线可用的 iPhone 阅读器，可配置 Cloudflare Worker 访问书源。
书架页严格按设计稿（780×1688，390×844pt）还原；书源规则兼容「阅读」(Legado) 书源 JSON 子集。

**线上地址**：https://astesios.github.io/reader-app/ （Safari 打开 → 分享 → 添加到主屏幕）

## 快速开始

```bash
npm install
npm run dev        # 本地开发
npm test           # 单元测试（Vitest，24 项）
npm run build      # 生产构建（Vite + vite-plugin-pwa）
npm run preview    # 本地预览 dist
```

本地默认 base 为 `/reader-app/`，访问 `http://localhost:5173/reader-app/`。
可用 `VITE_BASE=/ npm run dev` 改为根路径。

## 部署到 GitHub Pages

1. 仓库名默认为 `reader-app`；若改名，`vite.config.js` 会在构建时用 `VITE_BASE` 覆盖，工作流已按仓库名注入。
2. 仓库 **Settings → Pages → Build and deployment → Source** 必须选择 **GitHub Actions**（否则 `deploy-pages` 报 “Get Pages site failed”）。
3. push 到 `main` 即触发 `.github/workflows/deploy.yml`：`npm ci → npm test → build → 上传 dist → 部署`。
4. 站点地址：`https://<owner>.github.io/<repo>/`，用 Safari 打开 → 分享 → 添加到主屏幕。

Action 已固定到 commit SHA（checkout v7.0.1 / setup-node v7.2.0 / configure-pages v6 / upload-pages-artifact v5 / deploy-pages v5）。升级时先核对上游安全公告，再替换 SHA 与注释版本。

## 目录

```
src/
├── app/           路由、全局状态
├── ui/            图标、Toast/Sheet、TabBar、扫码
├── pages/         书架、书源、阅读、我的、搜索、详情、阅读器
├── reader/        TXT 分章、EPUB 解析、分页引擎、章节懒加载、封面配色
├── sources/       书源 schema、规则求值、抓取、执行引擎
├── subscriptions/ 订阅书源合集
├── storage/       IndexedDB、仓储、备份恢复
├── offline/       Service Worker 注册与离线状态
├── data/          历史示例数据清理
└── styles/        设计令牌、组件、页面、阅读器样式
docs/              书源规则、排版引擎、数据模型、验收清单
tests/             Vitest 单元测试
scripts/           截图脚本（基于 CDP + 本机 Chrome）
```

## 能力与边界

**已实现**

- 书架：继续阅读卡、搜索入口、全部/在读/已读完筛选、最近阅读/添加时间/书名排序、长按操作。
- 本地导入：TXT（UTF-8/GBK 自动识别、章节正则分章）、EPUB（OPF/spine 解析、图片内联、DOMPurify 净化）、剪贴板粘贴。
- 阅读器：CSS 多列分页、左右翻页（点击 + 跟手拖拽 + 速度判定）、上下滚动模式、章节切换、字符偏移级进度恢复、目录、书签、阅读设置（字号/行距/字体/主题/缩进）、阅读历史与时长。
- 书源：Legado 书源 JSON 导入（文件/粘贴/二维码/订阅合集）、搜索聚合（最多 8 路并发、按相关度实时排序、逐源报错）、加入书架、目录懒加载正文。
- 数据：IndexedDB（Dexie）分表、三种范围备份（JSON/ZIP）、恢复校验、清空本机数据、存储用量展示。
- PWA：injectManifest + Workbox 预缓存、prompt 更新提示、离线导航回退、iOS 添加到主屏幕元信息。

**书源与部署边界**

- 在线书源优先浏览器直连。可配置 Worker 处理跨域、HTTP 书源和跨域 POST 搜索，详见 [Worker 部署说明](docs/worker代理.md)。
- 不执行 `@js:` 书源规则（禁止第三方脚本），导入时统计并在书源详情提示。
- 无账号和云同步。GitHub Pages 分发前端，Worker 可选。
- iOS 不保证后台批量下载；订阅刷新只在前台触发。
- 不打包中文字体：正文优先系统宋体，控制首屏预缓存体积。

## 设计还原

书架页按设计稿实测值实现：背景 `#F6F4EF`、绿色卡 `#3F5F4E` 系、香槟进度条 `#D9CFAE`、20px 页面边距、183px 卡片高、107×160 封面、三列 14px 间距、底部四 Tab。
其余页面沿用同一套令牌（见 `src/styles/tokens.css`），不新增视觉语言。

## 验证

```bash
# 1. 构建并预览
npm run build && npm run preview
# 2. 另一个终端跑截图（需要本机 Chrome 与 CDP 端口 9333）
node scripts/shoot.mjs
#    线上站点渲染检查（先用 --remote-debugging-port=9333 启动 Chrome）
node scripts/live-check.mjs https://astesios.github.io/reader-app/
```

截图落在 `.shots/`：shelf / sources / history / me / detail / reader / shelf-scrolled。

## 已知问题

- 相机扫码未在真机验证；桌面环境请用「导入 JSON 文件」。
- 极长章节在 iOS Safari 上多列重排偏慢（见 `docs/排版引擎.md`）。
- 详情页目前也在 TabBar 布局内（返回按钮可回到书架），阅读页为全屏。
