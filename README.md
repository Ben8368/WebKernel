# AutoOAI 0.1.0

小红书公开搜索结果 → 前 5 张有效图文笔记封面 → 豆包多图视觉核验 → 本地记录 / CSV 导出。

## 架构

MV3 使用 TypeScript 构建。提示词生成和豆包回复解析由 Core 仓库的 Rust/Wasm 内核在浏览器本地执行。扩展从 GitHub 获取 Core 配置与最新 Release，验证 RSA 签名、兼容版本及 Wasm SHA-256 后加载；不需要 Core Worker 或独立服务器。

Core 仓库转为 Private、配置不可访问、Core 签名错误、运行时低于 Core 配置的最低版本或租期到期时，新任务会停止。Core 与扩展各自独立发布。客户端授权提高替换和误配置门槛，无法阻止用户修改扩展或复制已下载的 Wasm。

## 安装

1. 在 GitHub Releases 下载 `AutoOAI-v<版本>.zip` 并解压到固定目录。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，选择「加载已解压的扩展程序」，指定包含 `manifest.json` 的目录。
3. 固定「AutoOAI」。打开普通 HTTPS 网页，点击扩展图标，在右上角打开浮窗。再次点击图标、点击浮窗外部或按 Esc 可收起。Chrome 内部页等不允许注入的页面会改为打开独立面板页。
4. 更新时将新版本解压到原扩展目录，再在扩展管理页点击重新加载，保留扩展 ID 和本机任务记录。

## 使用

- 点击「打开两平台登录」，在自己的小红书和豆包账户中正常登录；首次登录或验证码由你自行处理。
- 导入 XLSX、UTF-8 CSV、TXT，或粘贴地点（每行一个）。XLSX 读取首个工作表；最多 500 个地点，单文件不超过 20 MB。
- 确认拥有图片使用及提交权限并遵守平台规则后开始任务。
- 扩展按地点顺序搜索小红书，读取前五个不同的有效图文笔记封面，提交豆包进行地点核验。任务运行期间请保留启动浮窗的网页标签。
- 找不到五张图片、平台限制访问、上传状态不明确或回复格式不符合要求时，任务会暂停。
- 结果保存在本机，可在浮窗查看或导出 CSV。收起浮窗后任务继续运行；关闭网页标签或浏览器会中断运行。

## 发布配置

MV3 仓库设置以下 Actions 配置：

- Secret `BUILD_SIGNING_PRIVATE_KEY_B64`：扩展凭证 RSA PEM 私钥做 Base64。Core 仓库若继续验证扩展发布凭证，也须配置对应公钥。
- Variable `CHROME_EXTENSION_PUBLIC_KEY_B64`：固定 Chrome 扩展 ID 的 RSA SPKI DER 公钥做 Base64，跨版本复用。
- Variable `CORE_RUNTIME_PUBLIC_KEY_B64`：Core 仓库 `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 的 RSA SPKI DER 公钥做 Base64。

稳定版 `v<版本>` Release 触发 Actions。构建需要 Node.js 22 和 `npm ci`，生成已签名扩展及 ZIP。

Core 仓库另需 Actions Secret `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64`；MV3 仓库 Actions Variable `CORE_RUNTIME_PUBLIC_KEY_B64` 保存其匹配的 SPKI DER 公钥。MV3 构建只内置公钥。Core 稳定版 Release 会构建 `wasm32-unknown-unknown`，对 `runtime-manifest.json` 原始字节签名，并上传 `core.wasm`、清单及独立签名文件。不要把私钥提交到仓库或放入 MV3 构建。

每次 Core Release 后，将 `runtime-config.json.latestCoreVersion` 更新为新版本。每次 MV3 Release 后，将 Actions 摘要中的 `releasedAt` 登记到 Core 仓库 `runtime-config.json` 的 `releaseWindows[版本号]` 并提交。保留首次登记时间；撤销单个发布时，把其 `github-release-<id>` 加入 `revokedBuildIds`。

## 本地开发

```powershell
npm ci
npm run build
npm run typecheck
```

生成 `dist/AutoOAI/`，可在 Chrome 开发者模式加载。未签名开发构建不能运行需要正式发布授权的任务。

真实账号环境中的小红书搜索、豆包上传、发送和回复读取仍需联调。网站 DOM 改版可能影响适配器；先用一个公开地点确认流程。扩展仅通过正常网页交互，不使用私有接口或绕过访问限制的方式。
