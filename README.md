# AutoOAI

AutoOAI 是 Chrome MV3 独立工作台，提供桌面、Dock、应用窗口和运行状态面板。

开发约定见 [AGENTS.md](AGENTS.md)。

## 架构

工作台使用 TypeScript 和 React 构建。点击扩展图标会打开或聚焦已有工作台。右侧运行状态直接读取 Chrome 系统指标，任务中心读取 AutoOAI 发起的 Chrome 下载。

「设置工作区」「下载」和「应用中心」提供内置窗口。应用中心从 Core 读取签名目录，支持安装、更新、启用、停用和卸载。右上角的「核心」指示器使用签名 Core 客户端检查运行状态。「地点核验」从 Core 的签名应用包读取界面文案和流程，后台任务执行器调用内置网站驱动，按任务固定应用包和 Wasm 的版本及摘要。

## 安装

1. 在 GitHub Releases 下载 `AutoOAI-v<版本>.zip`，解压到固定目录。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 固定「AutoOAI」，点击扩展图标打开独立工作台。
4. 更新时把新版本解压覆盖到原目录，再在扩展管理页点击「重新加载」，以保留扩展 ID 和本机任务记录。

## 使用

- 从桌面图标打开「设置工作区」「下载」和「应用中心」，使用 Dock 切换已打开的窗口。
- 从应用中心安装「沙箱样例」，授权读取合成测试数据后点击「运行」。独立更新在同一工作台内进行，已安装版本和授权保存在本机。
- 点击桌面右上角的状态条可展开系统指标和任务中心。
- 状态条展开时，「核心」以绿色表示就绪，以红色表示不可用。将鼠标停在图标上可查看检查结果。
- 在应用中心安装并打开「地点核验」，逐行添加地点或导入 XLSX、UTF-8 CSV、TXT。用「打开网站登录」完成站点登录，确认封面使用和提交授权后开始任务。首次使用时按 Chrome 提示授权所需网站。实际核验需要已登记且在租期内的签名发布版。
- 关闭工作台后，后台仍可推进已启动任务。重新打开可查看状态、暂停或导出 CSV。扩展重启后，已确认发送的任务会在原会话可辨认、等待期限有效时继续读回复。若发送状态不明，使用「只读恢复回复」核对原会话；需要核对上传的任务可以在用户确认后重新排队。
- 第一次使用时会迁移本机 `locationChecker_v1` 的地点、结果和设置，保留源记录。旧任务只有在保存了可辨认的会话地址时才能只读恢复。

## 发布配置

MV3 仓库需要以下 Actions 配置：

- `release` Environment 的 Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 用于签署扩展发布凭证，值为 RSA 私钥 PEM 的 Base64 编码。
- Variable `CHROME_EXTENSION_PUBLIC_KEY_B64`：用于固定 Chrome 扩展 ID 的 RSA SPKI DER 公钥，做 Base64，跨版本复用。
- Variable `CORE_RUNTIME_PUBLIC_KEY_B64`：与 Core 仓库 Secret `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 配对的 RSA SPKI DER 公钥，做 Base64。发布脚本继续校验此公钥格式。
- Variable `CORE_APP_PUBLIC_KEY_B64`：Core 应用签名专用的 RSA SPKI DER 公钥，做 Base64。配置后应用中心可以读取正式签名目录。开发构建也可使用该公钥验证测试目录。

发布步骤：

1. 修改 `package.json` 的 `version`（构建时会写入 `manifest.json`）并提交。
2. 在 `main` 历史内的提交上创建 tag 为 `v<版本>` 的稳定版 GitHub Release。Actions 使用固定版本的 Node.js 执行 `npm ci`、`npm test` 和 `npm run package`，生成签名扩展并上传 `AutoOAI-v<版本>.zip`。
3. 把正式发布的 `releasedAt` 原样登记到 Core 仓库 `runtime-config.json` 的 `releaseWindows[版本号]`，供核心状态和核验流程验证。已登记的时间保持原值。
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

应用中心的 Chromium 回归使用隔离配置和签名夹具。准备 Playwright 和 Chromium 后运行 `node --test tests/app-catalog-browser.mjs`。可通过 `PLAYWRIGHT_MODULE` 和 `CHROMIUM_EXECUTABLE` 指定本机已有的 Playwright 模块和 Chromium 可执行文件。`CORE_WORKSPACE` 默认指向相邻的 Core 工作区。

地点核验的 Chromium 回归使用相同环境。先在 Core 运行 `cargo build --locked --release --target wasm32-unknown-unknown`，再在 MV3 运行 `node --test tests/location-app-browser.mjs`。测试使用签名应用包、实际 Wasm 和本地站点夹具，核对独立更新、浏览器重启后按旧包恢复及每个会话的发送次数。
