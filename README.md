# AutoOAI

Chrome MV3 扩展：按地点搜索小红书公开结果，取前 5 张有效图文笔记封面，提交豆包做多图视觉核验，结果保存在本机并可导出 CSV。

开发约定见 [AGENTS.md](AGENTS.md)。

## 架构

扩展使用 TypeScript 构建。提示词生成和豆包回复解析由 [oai-ads-workflow-core](https://github.com/Ben8368/oai-ads-workflow-core) 的 Rust/Wasm 内核在浏览器本地执行。扩展从 GitHub 读取 Core 运行配置和对应 Release，验证 RSA 签名、兼容版本及 Wasm SHA-256 后加载，不需要 Worker 或独立服务器。

以下情况会停止新任务：Core 仓库转为 Private、运行配置不可访问、Core 签名错误、版本低于 Core 配置的最低要求、扩展发布未登记或已撤销、发布凭证租期（30 天）到期。Core 与扩展各自独立发布。客户端授权能提高替换和误配置的门槛，但无法阻止用户修改扩展或复制已下载的 Wasm。

## 安装

1. 在 GitHub Releases 下载 `AutoOAI-v<版本>.zip`，解压到固定目录。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 固定「AutoOAI」。打开普通 HTTPS 网页，点击扩展图标，浮窗会在右上角打开；再次点击图标、点击浮窗外部或按 Esc 可收起。Chrome 内部页等不允许注入的页面会改为打开独立面板页。
4. 更新时把新版本解压覆盖到原目录，再在扩展管理页点击「重新加载」，以保留扩展 ID 和本机任务记录。

## 使用

- 点击「打开两平台登录」，在自己的小红书和豆包账号中正常登录；首次登录或验证码需自行处理。
- 导入 XLSX、UTF-8 CSV、UTF-8 TXT，或直接粘贴地点（每行一个）。XLSX 只读取第一个工作表，最多 500 个地点，单个文件不超过 20 MB。Excel 导出的旧编码 CSV 请另存为 CSV UTF-8 或直接使用 XLSX。
- 确认拥有图片使用及提交权限、并遵守平台规则后，开始任务。
- 扩展按地点顺序搜索小红书，读取前 5 个不同的有效图文笔记封面，提交豆包核验地点。任务运行期间请保留启动浮窗的网页标签。
- 找不到 5 张图片、平台限制访问、上传状态不明确或回复格式不符合要求时，任务会暂停。
- 结果保存在本机，可在浮窗查看或导出 CSV。收起浮窗后任务继续运行；关闭该网页标签或浏览器会中断任务。

## 发布配置

MV3 仓库需要以下 Actions 配置：

- `release` Environment 的 Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 用于签署扩展发布凭证，值为 RSA 私钥 PEM 的 Base64 编码。
- Variable `CHROME_EXTENSION_PUBLIC_KEY_B64`：用于固定 Chrome 扩展 ID 的 RSA SPKI DER 公钥，做 Base64，跨版本复用。
- Variable `CORE_RUNTIME_PUBLIC_KEY_B64`：与 Core 仓库 Secret `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 配对的 RSA SPKI DER 公钥，做 Base64。MV3 构建只内置公钥，不要把任何私钥提交到仓库或放进构建产物。

发布步骤：

1. 修改 `package.json` 的 `version`（构建时会写入 `manifest.json`）并提交。
2. 在 `main` 历史内的提交上创建 tag 为 `v<版本>` 的稳定版 GitHub Release。Actions 使用固定版本的 Node.js 执行 `npm ci`、`npm test` 和 `npm run package`，生成签名扩展并上传 `AutoOAI-v<版本>.zip`。
3. 把 Actions 摘要中的 `releasedAt` 原样登记到 Core 仓库 `runtime-config.json` 的 `releaseWindows[版本号]` 并提交到 `main`。未登记前该版本无法运行任务；已登记的时间不要修改。
4. 需要撤销某个发布时，在 Core 仓库把其 `github-release-<id>` 加入 `revokedBuildIds`。

Core 的发布与运行配置维护见 Core 仓库 README。

将 `release` Environment 限制为发布 tag，配置审批人，并用 Ruleset 限制 `v*` tag 的创建、更新和删除。迁移时用私钥备份配置 Environment Secret，核对发布配置后移除原仓库级同名 Secret。

## 本地开发

```powershell
npm ci
npm test
npm run typecheck
npm run build
```

构建结果在 `dist/AutoOAI/`，可在 Chrome 开发者模式中加载。未签名的开发构建只能查看界面，不能运行需要正式发布授权的核验任务。

与 Core 的契约测试需要本地 Core 仓库，先在 Core 中执行 `cargo build --locked --release --target wasm32-unknown-unknown`，再运行：

```powershell
$env:CORE_WORKSPACE = '..\oai-ads-workflow-core'
node --import tsx --test tests/runtime-contract.test.mjs
```

真实账号环境下的小红书搜索、豆包上传、发送和回复读取仍需联调。网站 DOM 改版可能影响适配器，建议先用一个公开地点确认流程。扩展只通过正常网页交互操作，不使用私有接口，也不绕过访问限制。
