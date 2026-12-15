# WebKernel 开发约定

本仓库只维护 Chrome MV3 宿主和产品组装，不部署服务。用户态由独立 WebOS 工作区提供。`extension/hal` 封装浏览器，`extension/kernel` 提供 IPC、调度、授权和持久化，`extension/app-catalog` 管理验签、安装和沙箱，`extension/lib` 负责签名运行时和发布凭证。入口只消费 `@product/*`，不得硬编码应用 ID、网站选择器或导入用户态内部源码。

公开 SDK 通过 `tsconfig.json` 的 `@kernel/*` 定义。修改契约需在两仓运行测试。`WEBOS_WORKSPACE` 默认为同级 `../WebOS`，`.product` 是自动组装目录，不能手改。发布时在 release 环境配置 `WEBOS_RELEASE_SHA` 并先完成不带密钥的组装。扩展授权不能替代应用声明与当前授权，禁止给远程代码暴露任意脚本执行或工作台 IPC。

## 与 Core 的契约

- 运行配置要求 `schemaVersion === 2`；清单字段、资产名和 ABI 见 `core-client.ts`。WebOS 发布运行配置和签名 Core，任何改动都要同时检查 WebOS 仓库并说明对已安装旧扩展的影响。
- Core 返回 `null` 表示输入无效或回复不合格，扩展应当继续等待或暂停任务，不能自行放宽解析。不要在扩展里重新实现提示词或解析逻辑。
- Wasm 实例化时不提供任何 import，只调用 `memory`、`alloc`、`dealloc`、`process`、`output_len`。

## 授权与 fail closed

- 每次调用 Core（任务开始的 `assertCoreReady`、生成提示词、解析回复）都会重新读取运行配置并检查：`enabled`、最低扩展版本、`releaseWindows[version]` 与本构建 `releasedAt` 一致、`expiresAt` 恰为其后 30 天、`buildId` 未被撤销、Core 版本不低于 `minimumCoreVersion`。
- 授权检查点保持在任务开始、上传前和发送前。任何网络、配置、签名、哈希、版本错误都停止发送并暂停任务，已有结果保留在任务存储中。
- 不要增加缓存或降级路径来绕过上述检查；运行时缓存仅以 Wasm SHA-256 复用实例。
- 客户端授权不是 DRM，文档和提示中不要宣称能防止用户修改扩展。

## 网页适配与任务

- 只通过正常网页交互操作小红书和豆包，不调用私有接口，不绕过登录、验证码或访问限制。
- 小红书与豆包选择器从各自签名应用包读取；新任务必须安装并启用两款适配应用。适配包只含 JSON 配置，由宿主校验后使用，不执行应用代码。
- 网站 DOM 可能改版：适配器在找不到元素、状态不明确或上传结果不确定时返回错误并暂停任务，不要猜测或重复提交。
- 任务状态变更后立即持久化；修改任务调度时注意重复提交、恢复运行和失败后结果保留。
- 新任务在后台固定 Core 版本和摘要，上传及发送前写入检查点。只有正常执行路径可提交，恢复路径按原任务编号和会话只读读取。旧存储 `locationChecker_v1` 作为 IndexedDB 首次迁移来源保留。
- `manifest.json` 保持最小权限；新增权限、host 或修改 CSP（当前仅为 Wasm 开放 `wasm-unsafe-eval`）需说明理由。

## 构建与发布

- 扩展通过 GitHub Releases 分发签名 ZIP，解压后在 Chrome 开发者模式下加载。项目不计划上架 Chrome 网上应用店（Chrome Web Store）。
- 以 `package.json` 为扩展版本来源。用 `npm version <版本> --no-git-tag-version` 同步锁文件，构建时把版本写入产物的 `manifest.json`。稳定版 Release tag 必须是 `v<version>`。
- `release.yml` 在 Windows 上运行 `npm test` 和 `npm run package`，上传 `WebOS-v<版本>.zip`，并在摘要中给出需登记到 WebOS `runtime-config.json` 中 `releaseWindows` 的 `releasedAt`。
- Secret `BUILD_SIGNING_PRIVATE_KEY_B64` 存放在 `release` Environment，只在发布构建中使用。Variable `CHROME_EXTENSION_PUBLIC_KEY_B64` 固定扩展 ID。Variable `CORE_RUNTIME_PUBLIC_KEY_B64` 必须与 WebOS 的 Core 签名私钥配对，构建时内置到 JavaScript。产物中不得包含私钥。
- 未签名的开发构建可用于操作工作台。后台网站核验使用已登记且租期有效的签名发布构建。
- 工作流保持最小权限、Action 固定到 commit SHA、`persist-credentials: false`。

## 检查命令

提交前运行，与 CI 一致：

```sh
npm run compose
npm ci
npm test
npm run typecheck
npm run build
```

改动 `core-client.ts`、`core-config.ts` 或构建元数据时，先在 WebOS 根目录构建 Wasm，再在 WebKernel 根目录运行契约测试。非同级检出时将 `WEBOS_WORKSPACE` 和 `CORE_WORKSPACE` 指向 WebOS 根目录。

```sh
# WebOS
cargo build --locked --release --target wasm32-unknown-unknown
# WebKernel
npm run compose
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

## Code Review Rules

- PR 代码审查以文件差异为范围，跳过逐提交的 AI 署名、作者和提交者身份，以及工具参与情况的核验。
- 如果 PR 修改署名约定或校验逻辑，审查范围限于这些文件变更的正确性。

文档和界面文案统一使用中文；命令、标识符和文件名保持原样。
