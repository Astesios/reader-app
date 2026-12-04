# 书源请求代理

阅间在 PWA 内解析书源规则，存储书架、章节和阅读进度。配置 Worker 后，普通 HTTPS GET 优先直连，浏览器因跨域或网络错误无法读取时，再由 Worker 请求书源。HTTPS 页面访问 HTTP 书源会直接走 Worker。配置代理时，跨域 POST 搜索也直接走 Worker，避免浏览器拒读响应后重复提交。

## 部署

1. 在 Cloudflare Dashboard 打开现有 `yuejian` Worker，用仓库里的 `workers/source-proxy.js` 更新代码。
2. Settings → Variables and Secrets 保留现有的 Secret `ACCESS_KEY`。
3. 新建文本变量 `SOURCE_REQUEST_HOSTS`，填写准备启用的书站域名，多个域名用英文逗号分隔。这里填搜索、详情、目录、正文及必要跳转使用的准确主机名。变量留空时，在线请求接口拒绝所有书源域名。
4. 在阅间「我的 → 下载代理」填入 Worker 的 HTTPS 地址和 `ACCESS_KEY`。原来已保存的配置可以继续使用。

Worker 的浏览器访问来源为 `https://astesios.github.io`。如以前端的其他域名部署，需相应调整 `ALLOWED_ORIGIN`。

## 当前支持

- `GET /?url=...` 下载 YCKCEO 单源或合集、GitHub Raw 和 jsDelivr 的 `/gh/` 文件，响应上限 12 MiB。下载重定向逐跳校验域名和路径。内置源库继续使用 GitHub Pages 的 gzip 分片。
- `GET /source-hosts` 返回当前允许代发的准确域名。PWA 仅在首次需要代发时读取，随后在当前会话缓存 10 分钟，避免对未配置的书站逐一请求 Worker。
- `POST /source-request` 代发白名单书站的 GET 和 POST，支持静态搜索请求选项和表单或 JSON 请求体。Worker 最多等待 12 秒，每次响应上限 3 MiB。
- Worker 只转发 Accept 和 Content-Type 请求头，书源的 Cookie、令牌和自定义授权头留在原有直连路径。在线代理逐跳校验重定向目标。可执行的书源脚本和需要 WebView 的书源仍需独立兼容。

## 验证

部署后先挑一个允许的书源，验证「搜索 → 加入书架 → 打开目录 → 阅读首章」。浏览器网络面板中，能直连的 HTTPS GET 应直接请求书站，只有需要代发的请求才访问 Worker 的 `/source-request`。在 Worker 日志可核对请求是否到达，测试时使用已配置的访问口令。
