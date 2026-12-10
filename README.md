# AutoOAI

AutoOAI 是 Chrome MV3 独立工作台，沿用 [uNAS](https://github.com/Ben8368/uNAS) 的桌面与窗口管理。壁纸、Dock 外观、原版文件管理和下载图标以及右侧卡片样式沿用飞牛 fnOS 参考页面。支持关联本地工作目录，并将文件直链提交给 Chrome 下载。

开发约定见 [AGENTS.md](AGENTS.md)。

## 架构

工作台使用 TypeScript 和 React 构建。点击扩展图标会打开或聚焦已有工作台。目录授权保存在扩展的 IndexedDB 中，重新打开时校验读取权限。右侧运行状态直接读取 Chrome 系统指标，任务中心读取 AutoOAI 发起的 Chrome 下载。

地点核验和签名 Core 客户端源码保留供后续接入，当前工作台提供目录设置和下载。

## 安装

1. 在 GitHub Releases 下载 `AutoOAI-v<版本>.zip`，解压到固定目录。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 固定「AutoOAI」，点击扩展图标打开独立工作台。
4. 更新时把新版本解压覆盖到原目录，再在扩展管理页点击「重新加载」，以保留扩展 ID 和本机任务记录。

## 使用

- 从桌面图标打开「设置工作区」或「下载」，使用 Dock 切换已打开的窗口。
- 在「设置工作区」选择、更换或解除关联目录。浏览器需要重新授权时，点击「恢复授权」。
- 在「下载」中提交文件直链或打开 Chrome 下载记录。
- 用右侧面板顶部的按钮展开或收起系统和任务。

## 发布配置

MV3 仓库需要以下 Actions 配置：

- `release` Environment 的 Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 用于签署扩展发布凭证，值为 RSA 私钥 PEM 的 Base64 编码。
- Variable `CHROME_EXTENSION_PUBLIC_KEY_B64`：用于固定 Chrome 扩展 ID 的 RSA SPKI DER 公钥，做 Base64，跨版本复用。
- Variable `CORE_RUNTIME_PUBLIC_KEY_B64`：与 Core 仓库 Secret `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 配对的 RSA SPKI DER 公钥，做 Base64。发布脚本继续校验此公钥格式。

发布步骤：

1. 修改 `package.json` 的 `version`（构建时会写入 `manifest.json`）并提交。
2. 在 `main` 历史内的提交上创建 tag 为 `v<版本>` 的稳定版 GitHub Release。Actions 使用固定版本的 Node.js 执行 `npm ci`、`npm test` 和 `npm run package`，生成签名扩展并上传 `AutoOAI-v<版本>.zip`。
3. 对接地点核验后，把正式发布的 `releasedAt` 原样登记到 Core 仓库 `runtime-config.json` 的 `releaseWindows[版本号]`。已登记的时间不要修改。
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

构建结果在 `dist/AutoOAI/`，可在 Chrome 开发者模式中加载并操作工作台。

与 Core 的契约测试需要本地 Core 仓库，先在 Core 中执行 `cargo build --locked --release --target wasm32-unknown-unknown`，再运行：

```powershell
$env:CORE_WORKSPACE = '..\oai-ads-workflow-core'
node --import tsx --test tests/runtime-contract.test.mjs
```
