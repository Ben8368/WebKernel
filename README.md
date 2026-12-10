# AutoOAI

Chrome MV3 独立工作台。当前前端来自 [uNAS](https://github.com/Ben8368/uNAS) 的桌面、下载和文件管理 APP。这里可以提交下载、管理授权的本地文件，并查看浏览器下载、临时缓存和回收站。

开发约定见 [AGENTS.md](AGENTS.md)。

## 架构

工作台使用 TypeScript 和 React 构建。点击扩展图标会打开工作台标签，已有标签时会切回该页。下载 APP 将支持的直链交给 Chrome，网页链接保留 uNAS 的演示任务流程。文件管理使用浏览器授权访问本地目录。系统面板使用 Chrome 的 CPU、内存和存储权限读取本机指标。

地点核验和签名 Core 客户端源码保留供后续接入，当前工作台只加载 uNAS 前端及其浏览器和本地服务适配。

## 安装

1. 在 GitHub Releases 下载 `AutoOAI-v<版本>.zip`，解压到固定目录。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 固定「AutoOAI」，点击扩展图标打开独立工作台。
4. 更新时把新版本解压覆盖到原目录，再在扩展管理页点击「重新加载」，以保留扩展 ID 和本机任务记录。

## 使用

- 从桌面或左侧 Dock 的应用启动器打开「下载」或「文件管理」。
- 在「下载」中添加链接、筛选队列并查看任务详情。
- 在「文件管理」中选择本地目录，或切换到浏览器下载、回收站和临时缓存。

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
