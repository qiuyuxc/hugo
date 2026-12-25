# Kukie 的个人笔记

本站由 **Astro** 构建，在 Cloudflare Pages 上发布。文章继续放在 `content/posts/`，问题反馈由独立的 Feedback Desk 保存与处理。 [访问博客](https://www.kukie.cn/)

## 本地开发

仓库通过 `.node-version` 指定 Node.js 24.24.0（LTS），根目录 `package.json` 指定 pnpm 10.11.1。在仓库根目录执行以下命令，启动 Astro 开发服务。

```sh
npm --prefix prototypes/astro-blog ci
npm --prefix prototypes/astro-blog run dev
```

开发服务同时提供状态、反馈提交和反馈查询接口。接入本地反馈后台时，参考下文的联调命令。 [打开本地博客](http://127.0.0.1:8085/)

直接运行 `npm --prefix prototypes/astro-blog run build` 会生成子项目的 `dist/`。随后可用 `npm --prefix prototypes/astro-blog run preview` 查看静态预览。正式发布使用根目录的构建命令。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `prototypes/astro-blog/` | Astro 页面、组件、配置和测试 |
| `prototypes/astro-blog/android/` | Kukie 笔记 Android 客户端和单元测试 |
| `content/posts/` | Markdown 文章，支持嵌套目录 |
| `content/about.md`、`data/friends.json` | 关于页正文和友链数据（旧版 Hugo 仍保留 `data/links.yaml`） |
| `hugo.toml` | Astro 复用其中的头像、Twikoo、公告和页脚服务配置 |
| `static/` | 网站直接发布的图片、字体、图标和 Pages 路由清单 |
| `functions/` | Cloudflare Pages 的状态和反馈接口 |
| `scripts/build.mjs` | 根目录的 Astro 构建入口 |

### 写文章

在 `content/posts/` 新建 `my-post.md`。根据文件路径生成 `/posts/my-post/`，子目录也会体现在 URL 中。

```markdown
---
title: "文章标题"
description: "文章描述，用于列表、RSS 与页面描述"
date: 2026-01-01
cover: "/images/my-post.jpg"
categories:
  - 分类
tags:
  - 标签
aliases:
  - /p/my-post/
---

正文使用 Markdown 书写。
```

`cover` 支持图片 URL 或 `static/` 下的站内地址。添加旧地址到 `aliases` 可生成跳转规则。设置 `draft: true` 可将文章从构建中排除。

### 站点配置

- 站名与正式地址在 `prototypes/astro-blog/src/config/site.ts` 和 `prototypes/astro-blog/astro.config.mjs` 中维护。
- 头像读取 `hugo.toml` 的 `[params.author].avatar`，回退到 `static/hero/avatar.jpg`。主站标在 `static/brand/kukie.svg`。
- 文章、友链页和动态详情使用 Twikoo。服务地址来自 `hugo.toml` 的 `[params.twikoo].envId`，评论组件在接近视口时加载。
- 页脚导航和「更多」菜单共用 `prototypes/astro-blog/src/config/navigation.ts` 中的服务链接。版权起始年份和运行时间读取 `hugo.toml` 的 `[params.footer]`。

### 站点公告

Astro 读取 `hugo.toml` 的 `[params.siteBanner]`。变更开关、端点或超时后重新构建。

```toml
[params.siteBanner]
enable = true
endpoint = 'https://example.com/notice.json'
timeoutMs = 5000
```

浏览器在访问时拉取 JSON。`text` 是必填正文，`badge` 用作公告标题，`link` 提供跳转，`enabled: false` 暂停展示。更新远端 JSON 后，刷新页面即可读取新内容。勾选「这则公告不再提醒」会记住当前标题、正文和链接。

### 下载 App 与上新提醒

「更多」和页脚的「下载 App」打开 `/app/`。在 Pages 的生产和预览环境分别配置公开构建变量，改动后重新构建。

| 变量 | 用途 |
| --- | --- |
| `PUBLIC_APP_DOWNLOAD_URL` | APK 下载直链。留空时展示 GitHub Releases 入口。 |
| `PUBLIC_APP_NOTICE_URL` | 上新提醒 JSON 地址。留空时关闭提醒。跨域端点需允许站点读取。 |
| `PUBLIC_APP_NOTICE_ENABLED` | 设为 `false` 或 `0` 可单独关闭当前环境的提醒。 |

两个地址都支持 HTTPS 和以 `/` 开头的站内路径。`hugo.toml` 中 `[params.appNotice]` 的 `enable` 是总开关，`timeoutMs` 控制请求超时。远端 JSON 示例：

```json
{
  "enabled": true,
  "badge": "Kukie 笔记上新了",
  "text": "现在可以在文章末尾反馈勘误，文章地址会自动填好。"
}
```

`text` 必填。手机端从底部弹出半屏提醒，桌面端从右侧滑入右下角。点击「下载 App」打开 `/app/`。远端改为 `"enabled": false` 即可暂停，刷新页面生效。站点公告优先展示，两种提醒分别记住读者的选择。App 提醒的标题或正文变更后会重新提醒。

### Android 文章同步与发布

Astro 在构建时生成 `/api/posts.json` 目录和每篇文章的 `/api/posts/<文章路径>.json` 正文。App 启动或下拉刷新时从 `https://www.kukie.cn` 读取目录，打开文章时按 `revision` 校验正文。首次发布先部署博客，确认线上目录和目录中 `detail` 指向的正文都能返回 JSON。目录返回 404 时，App 会继续展示本地文章。

构建 APK 需要 Android SDK 37 和装有 `fonttools[woff]` 的 Python 3。安装 Astro 依赖后，从仓库根目录运行以下命令，将本次生成的文章打包供离线阅读。

```sh
npm --prefix prototypes/astro-blog run build
cd prototypes/astro-blog/android
./gradlew testDebugUnitTest assembleRelease
```

本地联调时可追加 `-PsiteUrl=http://<局域网地址>:8085`，生成连接本机预览的安装包。HTTP 地址会自动允许明文流量；不传该参数时仍使用 `https://www.kukie.cn`。

发布签名从 `RELEASE_STORE_FILE`、`RELEASE_STORE_PASSWORD`、`RELEASE_KEY_ALIAS`、`RELEASE_KEY_PASSWORD` 环境变量读取，也可写入已被忽略的 `android/local.properties`：

```properties
releaseStoreFile=/绝对路径/kukie-notes-release.keystore
releaseStorePassword=...
releaseKeyAlias=kukie-notes
releaseKeyPassword=...
```

签名密钥不得提交到仓库。配置后 `assembleRelease` 会直接生成已签名的 `Kukie-release.apk`；缺少配置时只生成未签名包。将签名包命名为 `Kukie-Notes-<版本号>.apk` 并上传到 `qiuyuxc/hugo` 的正式 GitHub Release。「在线更新」按文件名识别新版，安装前校验文件摘要、包名、版本和签名。后续发布需沿用同一签名，并递增 `versionName` 和 `versionCode`。确认安装包可以下载后，再启用上新提醒。

## 构建与部署

```sh
pnpm run build
```

根目录的 `build` 和 `build:cf` 由 `scripts/build.mjs` 安装 Astro 子项目的锁定依赖，再构建到 `public/`。Cloudflare Pages 使用仓库根目录，构建命令为 `pnpm run build`，输出目录为 `public`。配置见 `wrangler.toml`。

正式构建生成 canonical、`robots.txt`、`sitemap.xml`、RSS `index.xml` 和旧地址跳转文件 `_redirects`。Cloudflare Pages 的非 `master` 分支以及 Netlify、Vercel 的预览环境使用 `noindex` 模式。仓库提供 Netlify 和 Vercel 的静态构建配置。

`.github/workflows/indexnow.yml` 负责 Bing 的 IndexNow 收录推送。手动推送可从 Actions 启动该工作流。更换域名或 key 时，同步修改 `SITE_BASE`、`INDEXNOW_KEY` 和 `static/` 下同名的 key 文件。

### 状态与问题反馈

Cloudflare Pages 从仓库根目录的 `functions/` 部署接口。`static/_routes.json` 指定以下函数路由。

| 页面 | 同源 API | 用途 |
| --- | --- | --- |
| `/status/` | `GET /api/status` | 读取 Uptime Kuma 公开状态页 |
| `/feedback/`、`/feedback/lookup/` | `GET /api/feedback` | 读取 Cap 公开端点和组件脚本地址 |
| `/feedback/` | `POST /api/feedback` | 保存反馈并返回编号 |
| `/feedback/lookup/` | `POST /api/feedback/lookup` | 验证 Cap 后查询反馈状态和公开回复 |
| `/links/` | `GET / POST /api/friend-apply` | 读取 Cap 配置并自动提交友链审批 PR |

博客的反馈接口代理到独立部署的 Feedback Desk。反馈存储、Cap 验证、SMTP 邮件和 Webhook 通知由反馈后台处理，Webhook 支持飞书 Relay。 [Feedback Desk 部署说明](https://github.com/qiuyuxc/feedback-desk)

在 Cloudflare Pages 项目的 **Settings → Variables and Secrets** 配置对应环境。

| 变量 | 用途 |
| --- | --- |
| `FEEDBACK_TICKETS_URL` | 反馈服务的 HTTPS 源站，例如 `https://tickets.example.com` |
| `FEEDBACK_TICKETS_API_KEY` | 加密 Secret，使用反馈服务的 `FEEDBACK_API_KEY` |
| `FEEDBACK_HOSTNAMES` | 可选。逗号分隔的允许访问主机名，默认 `www.kukie.cn` |
| `UPTIME_KUMA_STATUS_PAGE_URL` | 可选。完整的公开 HTTPS 状态页地址，默认 `https://status.kukie.cn/status/kukie` |
| `FRIEND_APPLY_GITHUB_TOKEN` | 加密 Secret。仅授权当前仓库 `Contents(R/W)`、`Pull requests(R/W)` 的 Fine-grained PAT（也可兼容 `GITHUB_TOKEN`） |
| `CAP_VERIFY_MODE` | 友链申请 Cap 验签模式：`feedback-desk`（默认）或 `siteverify` |
| `FRIEND_APPLY_HOSTNAMES` | 可选。允许提交友链申请的主机名列表，默认复用 `FEEDBACK_HOSTNAMES` 或 `www.kukie.cn` |

在反馈后台的「人机验证」保存自部署 Cap 的端点和验证设置。如果由 Cap 面板提供组件，把安装代码中的脚本地址填入「Cap 组件脚本地址」。访客提交后可以使用反馈编号查询，每次查询需要通过 Cap 验证。

### 本地联调反馈

先启动监听 `127.0.0.1:8090` 的 Feedback Desk 并配置 Cap。在博客仓库根目录执行以下命令，把 `.env` 示例路径替换成反馈服务的实际路径。

```sh
feedback_api_key=$(. /path/to/feedback-desk/.env && printf '%s' "$FEEDBACK_API_KEY")
FEEDBACK_TICKETS_URL=http://127.0.0.1:8090 \
FEEDBACK_TICKETS_API_KEY="$feedback_api_key" \
npm --prefix prototypes/astro-blog run dev
```

使用 `http://127.0.0.1:8085/feedback/` 或 `http://127.0.0.1:8085/feedback/lookup/` 联调。

构建到 `public/` 后也可用 `npx wrangler pages dev public` 测试 Pages Functions。在仓库根目录的 `.dev.vars` 配置 HTTPS 反馈源站和 API 密钥，并用 `FEEDBACK_HOSTNAMES` 允许实际访问的主机名，例如 `localhost`。

## 旧版 Hugo

旧主题和构建脚本保存在 `themes/aiovtue/`、`layouts/`、`assets/` 和 `scripts/build-hugo.mjs`。维护旧版时可运行 `pnpm run dev` 或 `node scripts/build-hugo.mjs`，需要 Hugo Extended。

历史设计与调试记录见 [Astro 开发记录](prototypes/astro-blog/NOTES.md)。
