# WebKernel：WebOS 的浏览器内核

WebOS 是 Chrome MV3 浏览器扩展，提供独立工作台、Dock、应用窗口和运行状态面板。项目不计划上架 Chrome 网上应用店（Chrome Web Store）。扩展通过 GitHub Releases 分发签名 ZIP，解压后在 Chrome 开发者模式下手动加载。

开发约定见 [AGENTS.md](AGENTS.md)。

## 独立工作流构建

在同级 WebOS 工作区可用时运行 `npm run build:workflows`，输出到 `dist/WebKernelWorkflows`。使用独立工作台，按清单组装受信工作流界面、后台和站点驱动，省去完整桌面。驱动清单声明可选站点范围，`scripting` 用于授权后的页面交互，`wasm-unsafe-eval` 用于加载签名 Core。沙箱应用不能调用受信工作台 IPC。

正式发行使用 `workflow-v<版本>`、固定的 `WEBOS_RELEASE_SHA` 和独立扩展公钥 `WORKFLOW_EXTENSION_PUBLIC_KEY_B64`。按工作流摘要在 WebOS 的 `runtime-config.json` 新增 `workflowReleaseWindows[版本]` 和 `workflowReleaseBuildIds[版本]`。没有这两项登记或签名无效时禁止运行网站核验。签名目录需包含 `workspace.workflows`。先安装小红书和豆包，再安装并打开 AutoOAI。三个构建使用独立存储，关闭工作流窗口保留队列。

## 纯内核独立宿主

只检出本仓库即可运行 `npm ci`、`npm run test:kernel` 和 `npm run build:kernel`。加载 `dist/WebKernel`，从扩展图标打开运行环境。开发构建若未配置 `CORE_APP_PUBLIC_KEY_B64`，只提供本地管理与诊断。宿主不需要 WebOS 源码或组装缓存，运行时只接受带有兼容 `workspace` 字段的签名目录。未提供签名工作台时，仍可停用、卸载和导出本地应用数据。

独立发行使用与 package.json 对应的稳定标签 `kernel-v<版本>`，由 release.yml 单独构建 `WebKernel-v<版本>.zip` 及二进制 `.zip.sig`。配置独立的 RSA 公钥变量 `KERNEL_EXTENSION_PUBLIC_KEY_B64`，不得复用完整工作台的扩展 ID。沿用应用验签变量和 release 环境的 ZIP 签名密钥。使用可信渠道取得的发布签名公钥运行 `openssl dgst -sha256 -verify build-public.pem -signature WebKernel-v<版本>.zip.sig WebKernel-v<版本>.zip`。发布时不要将独立宿主设为完整工作台的最新版本。独立宿主不登记 Core 租期，不加载产品驱动，没有网页脚本注入权限。

独立工作台只接收沙箱应用。签名目录的 `workspace` 声明 Kernel API 1、OS API 1、名称和应用 ID 列表。0.2.5 开发版会在下载前检查目录条目的 `requirements`，下载后核对签名包清单。旧目录没有该字段时仍检查包清单。独立宿主不提供 `downloads.active`、`system.idle` 和 `system.displays`。目录更新会使旧运行会话失效。

仅声明并获准使用 `input.text` 的应用可以分组运行。用空行分隔最多 16 组文本，总长最多 32,768 个 UTF-16 代码单元。每组运行前重新核验目录与授权，成功后保存进度和结果。关闭页面会停止运行。重新打开后输入相同的分组文本即可继续。宿主只保存输入摘要，不另存原文，应用返回的结果可能含原文。可离线导出或清除分组记录，更新应用版本或卸载应用会移除记录。

## 完整 WebOS 兼容构建

本仓库提供 MV3 宿主、权限、IPC、任务调度、包验证和运行时。React 工作台及所有业务实现在 WebOS。点击扩展图标打开或聚焦工作台，右侧面板通过 SDK 查看系统资源、内核调度和扩展更新。见[内核说明](extension/README.md)。

「文件管理」「下载」和「应用中心」共用 `DesktopWindow` 的白色窗口模板。应用中心从 WebOS 读取签名目录，支持安装、更新、启用、停用和卸载。右上角的「核心」指示器使用签名 Core 客户端检查运行状态。

AutoOAI、文件管理和下载的源码由 WebOS 管理，WebKernel 构建时使用固定的 WebOS 提交。AutoOAI 复用原地点核验队列和任务记录。文件管理和下载保留现有界面预览。

## 安装

1. 在 [WebKernel Releases](https://github.com/Ben8368/WebKernel/releases) 选择 `v<版本>`，下载完整工作台 `WebOS-v<版本>.zip` 并解压到固定目录。[WebOS Releases](https://github.com/Ben8368/WebOS/releases) 提供 Wasm Core、应用和驱动，安装扩展时无需手动下载这些资产。
2. 在 Chrome 120 或更高版本打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择解压后包含 `manifest.json` 的 `WebOS/` 目录。
3. 固定「WebOS」，点击扩展图标打开独立工作台。

## 使用

- 先从桌面进入「应用中心」安装 AutoOAI、文件管理或下载。已启用的应用出现在桌面，使用 Dock 切换已打开的窗口。图标按可用高度从上到下排列，每列排满后换到右侧下一列。
- 从应用中心安装「安全中心」，授权查看浏览器能力并读取合成测试记录后点击「运行」。独立更新在同一工作台内进行，已安装版本和授权保存在本机。
- 点击桌面右上角的状态条可展开系统指标和任务中心。
- 状态条展开时，「核心」以绿色表示就绪，以红色表示不可用。将鼠标停在图标上可查看检查结果。

## 发布配置

在 WebKernel 仓库设置以下 Actions 变量和密钥。

- `release` Environment 的 Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 用于签署扩展发布凭证，值为 RSA 私钥 PEM 的 Base64 编码。
- Variable `CHROME_EXTENSION_PUBLIC_KEY_B64`：用于固定 Chrome 扩展 ID 的 RSA SPKI DER 公钥，做 Base64，跨版本复用。
- Variable `CORE_RUNTIME_PUBLIC_KEY_B64`：与 WebOS 仓库 `release` Environment 的 Secret `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 配对的 RSA SPKI DER 公钥，做 Base64。发布脚本继续校验此公钥格式。
- Variable `CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64`：计划轮换 Core 签名期间使用的第二把公钥，格式相同。先部署同时信任两把公钥的扩展，再更新 Core 运行时发布密钥。
- Variable `CORE_APP_PUBLIC_KEY_B64`：WebOS 应用签名专用的 RSA SPKI DER 公钥，做 Base64。配置后应用中心可以读取正式签名目录。开发构建也可使用该公钥验证测试目录。
- Variable `CORE_APP_ROTATION_PUBLIC_KEY_B64`：计划轮换期间的第二个应用签名公钥，格式相同。过渡构建可验证两把公钥签发的目录和包，旧包迁移完成后发布仅信任新公钥的构建。

发布步骤：

1. 用 `npm version <版本> --no-git-tag-version` 同步 `package.json` 与锁文件并提交。构建从 `package.json` 读取版本并生成完整的 `dist/WebOS/manifest.json`。
2. 在 `main` 历史内的提交上创建 tag 为 `v<版本>` 的稳定版 GitHub Release。Actions 使用固定版本的 Node.js 执行 `npm ci`、`npm test` 和 `npm run package`，生成签名扩展并上传 `WebOS-v<版本>.zip`。
3. 将发布摘要中的 `releasedAt` 和 `buildId` 分别登记到 WebOS 仓库 `runtime-config.json` 的 `releaseWindows[版本号]` 和 `releaseBuildIds[版本号]`。保留既有登记。
4. 撤销发布时，将该版本的 `github-release-<id>` 加入 `revokedBuildIds`。更新提示会跳过已撤销、缺少构建 ID 或 ID 格式无效的版本。旧配置未提供构建 ID 时仍按原规则核验已安装的扩展。

Wasm Core 的发布与运行配置见 [WebOS README](https://github.com/Ben8368/WebOS#发布-core)。AutoOAI 的 Wasm 负责生成提示词和解析回复。WebKernel 在调用前检查发布凭证、租期、运行开关、撤销记录、签名和摘要。

`build-meta.json` 的 `projectName` 参与签名。完整工作台的新构建使用 `webos`，独立工作流使用 `webkernel-workflows`。已发布的 ZIP 由随包代码核验原凭证，不能单独替换元数据。WebKernel 从 v0.2.0 起兼容旧清单中的历史仓库地址，实际下载使用 `extension/release-source.json` 指定的 WebOS 仓库。

将 `release` Environment 限制为发布 tag 并配置审批人。发布标签规则保护已存在的 `v` 加数字开头的标签。工作流复核 GitHub 上 ZIP 资产的 SHA-256，将源码提交和摘要写入发布记录。迁移时用私钥备份配置 Environment Secret，核对发布配置后移除原仓库级同名 Secret。

## 诊断与分发

地点核验把最近 100 条任务状态变更与检查点一同保存。工作台的后台 `read` 响应通过 `queue.events` 返回任务 ID、时间、状态、阶段和稳定错误码。日志条目仅记录诊断字段。

构建时从 `extension/release-source.json` 读取应用仓库、索引分支和扩展仓库。`extension/lib/release-source.ts` 校验路径并生成下载地址。替换分发服务时，需要同步调整浏览器的主机权限、下载来源校验和历史运行清单的兼容范围。签名、摘要、版本和撤销校验仍由各自协议负责。

## 许可证

本仓库以 GNU Affero General Public License 第 3 版（`AGPL-3.0-only`）授权。完整条款见 [LICENSE](LICENSE)，正式 ZIP 随附同一份许可证。ZIP 中的 `build-meta.json` 记录构建所用 WebKernel 和 WebOS 的源码提交。

## 本地开发

使用与 CI 一致的 Node.js 22.24.0 和 npm。默认将两个仓库检出到同一父目录，WebKernel 会自动找到 `../WebOS`。如果目录不同，先按实际路径设置两个环境变量。

| 环境 | 用户态目录 | Wasm 工作区 |
| --- | --- | --- |
| PowerShell | `$env:WEBOS_WORKSPACE = 'D:/src/WebOS'` | `$env:CORE_WORKSPACE = $env:WEBOS_WORKSPACE` |
| Bash 或 Zsh | `export WEBOS_WORKSPACE="$HOME/src/WebOS"` | `export CORE_WORKSPACE="$WEBOS_WORKSPACE"` |

在 WebKernel 根目录运行以下命令。

```sh
npm ci
npm test
npm run typecheck
npm run build
```

构建结果在 `dist/WebOS/`，可在 Chrome 开发者模式中加载并操作工作台。

契约和 Chromium 回归默认使用同级 `../WebOS`。跨仓契约改动可在 WebKernel 的 **Runtime Contract** 手动选择 WebKernel 分支，输入配套的 `webos_sha`，从运行摘要核对实际测试的两个 SHA。正式发布将 `WEBOS_RELEASE_SHA` 设为 WebOS `main` 历史中通过审查的完整 SHA。工作流在签名前用该提交构建 Wasm 并验证运行时契约。

本地验证时，先在 [WebOS 根目录](https://github.com/Ben8368/WebOS#本地构建) 运行 `cargo build --locked --release --target wasm32-unknown-unknown`，再回到 WebKernel 根目录运行契约测试。测试会用临时密钥生成签名产物，最后重新构建开发版。

```sh
npm run compose
node --import tsx --test tests/runtime-contract.test.mjs
npm run build
```

应用中心和独立工作台的 Chromium 回归使用隔离配置和签名夹具。准备 Playwright 和 Chromium 后运行 `node --test tests/app-catalog-browser.mjs tests/standalone-browser.mjs`。可通过 `PLAYWRIGHT_MODULE` 和 `CHROMIUM_EXECUTABLE` 指定本机已有的 Playwright 模块和 Chromium 可执行文件。测试独立检出的 WebOS 版本时，先在该工作区构建 Wasm，再将 `CORE_WORKSPACE` 和 `WEBOS_WORKSPACE` 指向该目录，重新执行 `npm run compose`。

地点核验后台兼容性的 Chromium 回归使用相同环境和上述 Wasm 构建产物。在 WebKernel 根目录运行 `node --test tests/location-app-browser.mjs`，验证 AutoOAI 安装后的桌面入口、独立更新、浏览器重启后按旧包恢复及合成站点中的发送次数。
