# oai-ads-workflow-mv3 开发约定

本仓库是 Chrome MV3 扩展 AutoOAI 的 TypeScript 源码：按地点搜索小红书公开图文笔记，取前 5 张有效封面提交豆包做地点核验，结果保存在本机并可导出 CSV。提示词生成和回复解析不在本仓库实现，而是运行时从 `Ben8368/oai-ads-workflow-core` 的 GitHub Releases 下载签名 Wasm，在扩展页本地执行。不部署任何服务。

## 目录

| 路径 | 内容 |
| --- | --- |
| `extension/background.ts` | Service Worker：响应扩展图标，在 HTTPS 页面注入浮窗（含一次性令牌握手），受限页面改开独立面板页 |
| `extension/overlay.ts`、`panel-entry.ts`、`panel.html`、`panel.css` | 浮窗容器与面板页入口 |
| `extension/panel.ts` | 任务主流程：导入地点、状态机、暂停与恢复、`chrome.storage.local` 持久化、CSV 导出 |
| `extension/adapters/xhs.ts`、`doubao.ts` | 注入小红书/豆包页面的 DOM 适配：搜索、读取封面、上传、发送、读取回复 |
| `extension/lib/core-config.ts` | 匿名读取 Core `main` 分支的 `runtime-config.json` 并校验 |
| `extension/lib/core-client.ts` | 下载并验签运行清单、校验 Wasm 大小与 SHA-256、调用 JSON ABI |
| `extension/lib/build-metadata.ts`、`build-meta.json` | 发布凭证（`buildId`、`releasedAt`、`expiresAt`、签名）及本地验签 |
| `extension/lib/workflow-data.ts`、`xlsx.ts` | XLSX/CSV/TXT 地点解析、去重，CSV 导出（防公式注入） |
| `scripts/build.mjs`、`package.mjs` | esbuild 构建到 `dist/AutoOAI/`；`--release` 时签署凭证并打包 ZIP |
| `tests/` | Node 测试；`runtime-contract.test.mjs` 需要本地 Core 仓库 |

## 与 Core 的契约

- 运行配置要求 `schemaVersion === 2`；清单字段、资产名和 ABI 见 `core-client.ts`。这些由 Core 发布，任何改动都要同时检查 Core 仓库并说明对已安装旧扩展的影响。
- Core 返回 `null` 表示输入无效或回复不合格，扩展应当继续等待或暂停任务，不能自行放宽解析。不要在扩展里重新实现提示词或解析逻辑。
- Wasm 实例化时不提供任何 import，只调用 `memory`、`alloc`、`dealloc`、`process`、`output_len`。

## 授权与 fail closed

- 每次调用 Core（任务开始的 `assertCoreReady`、生成提示词、解析回复）都会重新读取运行配置并检查：`enabled`、最低扩展版本、`releaseWindows[version]` 与本构建 `releasedAt` 一致、`expiresAt` 恰为其后 30 天、`buildId` 未被撤销、Core 版本不低于 `minimumCoreVersion`。
- 授权检查点保持在任务开始、上传前和发送前。任何网络、配置、签名、哈希、版本错误都停止发送并暂停任务，已有结果保留，可查看和导出。
- 不要增加缓存或降级路径来绕过上述检查；运行时缓存仅以 Wasm SHA-256 复用实例。
- 客户端授权不是 DRM，文档和提示中不要宣称能防止用户修改扩展。

## 网页适配与任务

- 只通过正常网页交互操作小红书和豆包，不调用私有接口，不绕过登录、验证码或访问限制。
- 网站 DOM 可能改版：适配器在找不到元素、状态不明确或上传结果不确定时返回错误并暂停任务，不要猜测或重复提交。
- 任务状态变更后立即持久化；修改 `panel.ts` 时注意重复提交、恢复运行和失败后结果保留。
- `manifest.json` 保持最小权限；新增权限、host 或修改 CSP（当前仅为 Wasm 开放 `wasm-unsafe-eval`）需说明理由。

## 构建与发布

- 版本号只改 `package.json`，构建时写入 `manifest.json`。稳定版 Release tag 必须是 `v<version>`。
- `release.yml` 在 Windows 上运行 `npm test` 和 `npm run package`，上传 `AutoOAI-v<版本>.zip`，并在摘要中给出需登记到 Core `releaseWindows` 的 `releasedAt`。
- Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 存放在 `release` Environment，只在发布构建中使用。Variable `CHROME_EXTENSION_PUBLIC_KEY_B64` 固定扩展 ID。Variable `CORE_RUNTIME_PUBLIC_KEY_B64` 必须与 Core 的签名私钥配对，构建时内置到 JavaScript。产物中不得包含私钥。
- 未签名的开发构建只用于查看界面，不能运行核验任务。
- 工作流保持最小权限、Action 固定到 commit SHA、`persist-credentials: false`。

## 检查命令

提交前运行，与 CI 一致：

```powershell
npm ci
npm test
npm run typecheck
npm run build
```

改动 `core-client.ts`、`core-config.ts` 或构建元数据时，先在本地 Core 仓库执行 `cargo build --locked --release --target wasm32-unknown-unknown`，再运行契约测试：

```powershell
$env:CORE_WORKSPACE = '..\oai-ads-workflow-core'
node --import tsx --test tests/runtime-contract.test.mjs
```

## 提交署名

由 AI 编程工具参与完成的提交，必须在提交信息末尾空一行后附上该工具的署名，每个工具一行，不得省略或改写：

| 工具 | 署名 |
| --- | --- |
| Codex | `Co-authored-by: Codex <codex@openai.com>` |
| Cursor | `Co-authored-by: Cursor <cursoragent@cursor.com>` |
| Claude Code | `Co-authored-by: Claude Code <noreply@anthropic.com>` |

多个工具参与同一提交时，各自署名都要保留。只写当前实际参与的工具，不要替其他工具署名。

### PR 审核中的署名核验

报告署名缺失前，按具体提交 SHA 读取完整提交说明，并用 `git interpret-trailers --parse` 核对末尾署名。只有确认某个 AI 工具参与该提交、且其对应署名确实缺失时，才提出审核意见，并注明 SHA。无法读取完整提交说明或确认工具参与时，跳过该项。

文档和界面文案统一使用中文；命令、标识符和文件名保持原样。
