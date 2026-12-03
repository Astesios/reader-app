# 书源下载代理（Cloudflare Worker）

仅用于解决「链接导入书源时目标站不允许跨域」。文件在 `workers/source-proxy.js`。

## 边界

- **只代理下载书源 JSON**（GET 一个 JSON 文件）；
- **不代理**书源的搜索、目录、正文请求，因此 `X-MY-SRC` 之类的授权 Token 不会经过 Worker；
- App 侧的口令与代理地址只存在本机 IndexedDB，不写进书源 JSON。

## 部署

1. Cloudflare Dashboard → Workers & Pages → Create → Worker；
2. 把 `workers/source-proxy.js` 全文粘贴进去，Deploy；
3. Settings → Variables and Secrets → 添加 Secret：
   - 名称 `ACCESS_KEY`，值用 32 位随机串（`openssl rand -hex 16`）；
4. 按需修改文件顶部的白名单：

```js
const ALLOWED_HOSTS = new Set(['www.yckceo.com'])
const ALLOWED_PATHS = ['/yuedu/shuyuan/json/']
const ALLOWED_ORIGIN = 'https://astesios.github.io'
```

5. （可选）Cloudflare → Security → Rate limiting 加一条规则，例如每 IP 每分钟 30 次。

## 验证

```bash
# 无口令 → 401
curl -i "https://<worker>.workers.dev/?url=https://www.yckceo.com/yuedu/shuyuan/json/id/8204.json"

# 域名不在白名单 → 403
curl -i -H "Authorization: Bearer $ACCESS_KEY" \
  "https://<worker>.workers.dev/?url=https://example.com/a.json"

# 正常 → 200 JSON
curl -i -H "Authorization: Bearer $ACCESS_KEY" \
  "https://<worker>.workers.dev/?url=https://www.yckceo.com/yuedu/shuyuan/json/id/8204.json"
```

浏览器侧还需确认预检通过（`Origin: https://astesios.github.io` 时响应带 `Access-Control-Allow-Origin`）。

## App 内配置

「我的 → 下载代理」填入：

- 代理地址：`https://<worker>.workers.dev`
- 访问口令：`ACCESS_KEY` 的值

之后「从链接导入」和「订阅书源合集」会带上 `Authorization: Bearer <口令>` 走代理；代理失败会自动回退直连，两者都失败才报错，并保留「浏览器打开下载 / 复制链接」。

## 安全清单

| 项 | 现状 |
|---|---|
| 口令位置 | `Authorization` 头，不进 URL |
| 目标域名 | `Set` 精确匹配，不用 `endsWith` |
| 路径 | 前缀白名单，只放行书源 JSON |
| 方法 | 仅 GET |
| 跳转 | `redirect: 'manual'`，不跟随 |
| 超时/大小 | 12s / 3MB |
| CORS | 只回显 `astesios.github.io` |
| 密钥 | Cloudflare Secret，代码零硬编码 |

## 已知边界

- 口令泄露 = 代理可被白嫖，需轮换 `ACCESS_KEY` 并同步更新 App 设置；
- 白名单域名是书源站的**下载地址**（如 `www.yckceo.com`），不是书源实际书站；
- 若旧版无鉴权 Worker 曾上线，先删除它，并检查书源里的 Token 是否经过公共代理。
