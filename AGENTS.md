# OAI Ads Workflow 开发约定

本文件是两个仓库共用的开发规则。两个目录是独立 Git 仓库，各自管理版本、构建和发布。

## 仓库分工

| 目录 | GitHub 仓库 | 职责 |
| --- | --- | --- |
| `oai-ads-workflow-core/` | `Ben8368/oai-ads-workflow-core` | Rust 算法库、Wasm 构建、运行清单签名和公开运行开关 |
| `oai-ads-workflow-mv3/` | `Ben8368/oai-ads-workflow-mv3` | TypeScript Chrome MV3 扩展、网页适配、Wasm 加载与校验、签名 ZIP 和 Releases |

不部署独立后端。提示词生成和回复解析在浏览器本地执行；Core 通过 GitHub Releases 分发 Wasm 和签名清单。MV3 每次任务及发送前读取 Core 公开运行配置，下载资源后校验签名、版本、ABI 和 SHA-256。浏览器操作、任务状态、界面及本地结果仍由 MV3 负责。

## 运行与授权

- Core 正常运行时仓库为 Public。扩展匿名读取 `main/runtime-config.json`，校验 `schemaVersion`、`enabled`、最低扩展版本和最低 Core 版本。仓库转为 Private、配置不可访问或不兼容、`enabled` 为 `false` 时，扩展停止新任务。网络错误或无法确认授权时 fail closed；已保存结果仍可查看和导出。
- 每个 MV3 正式版本的首次 `releasedAt` 必须登记到 `runtime-config.json.releaseWindows[version]`，保持原值；`revokedBuildIds` 可撤销指定的 `github-release-<id>`。
- Core Release 上传 `core.wasm`、`runtime-manifest.json` 和对原始清单字节的 RSA 签名 `runtime-manifest.sig`；`runtime-config.json.latestCoreVersion` 指向当前版本。私钥只在 Core Actions Secret，MV3 构建物内置公钥。扩展先验签，再按 manifest 中的 SHA-256 和大小校验 Wasm，且只向其开放 JSON 请求/响应 ABI。
- MV3 Release 凭证有效期为首次发布时间起 30 天。扩展在本地验证凭证签名与租期。客户端授权不能防止用户修改扩展或复制已下载资源，不将其视为 DRM。
- 保留任务执行的授权检查点：任务开始、上传及发送前。出现网络、配置、签名、哈希或版本错误时停止发送，并保留已有结果。

## 构建与发布

- Core：稳定版 `v<版本>` GitHub Release 触发 Actions，构建 `wasm32-unknown-unknown`，使用 `CORE_RUNTIME_SIGNING_PRIVATE_KEY_B64` 签署清单并将 Wasm 与清单上传到该 Release。
- MV3：稳定版 `v<版本>` GitHub Release 触发 Actions，TypeScript 编译并打包 ZIP。`BUILD_SIGNING_PRIVATE_KEY_B64` 用于签署扩展凭证，`CHROME_EXTENSION_PUBLIC_KEY_B64` 固定扩展 ID，`CORE_RUNTIME_PUBLIC_KEY_B64` 与 Core 仓库签名私钥配对。
- 发布密钥只保存在各自 GitHub Actions Secrets；公钥可以保存在 Actions Variables。Core 运行清单公钥必须与 Core Release 工作流的私钥相配。

## 修改与验证

- 修改运行配置、清单、JSON Wasm ABI、签名字段或发布资产名称时，同时检查 Core 发布端与 MV3 消费端，并明确兼容策略。
- Rust 源码使用 `cargo fmt`；MV3 源码使用 TypeScript。受影响仓库按其 README 中的命令构建和检查。
