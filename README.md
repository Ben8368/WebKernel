# WebKernel

WebKernel 0.3 起只发布 Chrome MV3 引导内核。扩展提供安装、恢复、包验证、调度、存储和浏览器接口。桌面、应用中心、驱动实现和后台逻辑由 [WebOS](https://github.com/Ben8368/WebOS) 的签名系统镜像交付。日常构建、测试及发布只需本仓库。

## 安装和升级

1. 从 [Releases](https://github.com/Ben8368/WebKernel/releases) 下载 `WebKernel-v<版本>.zip` 和同名 `.zip.sig`。使用可信渠道取得的发布公钥运行 `openssl dgst -sha256 -verify build-public.pem -signature WebKernel-v<版本>.zip.sig WebKernel-v<版本>.zip`。
2. 解压至固定目录，在 `chrome://extensions` 开启开发者模式，加载含 `manifest.json` 的目录。原完整工作台升级时保持原目录、浏览器配置文件和扩展公钥，覆盖文件后重新加载。不要卸载扩展或清除存储。试验版独立宿主和工作流宿主使用过不同 ID，数据无法跨 ID 自动读取。
3. 点击扩展图标。首次启动下载并验证 PAT，自动进入桌面。后续先验证本地系统，再检查稳定通道。更新写入备用槽，下次启动生效。应用和驱动可在应用中心按需安装。
4. 启动失败时可重试或选择本地签名 PAT。直接打开 `chrome-extension://<扩展 ID>/workspace.html#recovery` 可进入恢复模式。安装器不会擦除队列、已安装应用或授权。缓存和手动安装都受有效期、兼容性和已知撤销约束。
5. 扩展自身仍由用户手动升级。已安装桌面在镜像有效期内可离线打开，应用授权与 Core 调用仍需联网。使用 AutoOAI 时先安装并启用小红书、豆包及 AutoOAI，确认网站授权并遵守网站规则。遇到登录、验证或提交状态不明确时按提示核对。

## 开发

```sh
npm ci
npm test
npm run typecheck
npm run build
```

输出为 `dist/WebKernel`。直接双击 `dist/BootDemo.html` 可演示引导流程，扩展内用 `workspace.html#demo`。演示不会下载镜像或修改存储。实际启动需要显式配置系统公钥。与同级 WebOS 本地联调时，先在 WebOS 运行 `npm ci` 和 `npm run build`，再在这里运行以下 PowerShell 命令。

```powershell
$env:SYSTEM_PUBLIC_KEY_B64 = Get-Content -Raw ../WebOS/dist/preview/preview.spki
npm run build
```

加载开发版后在恢复页选择同次构建的 PAT。预览公钥每次生成，正式版拒绝预览镜像。应用目录需另配 `CORE_APP_PUBLIC_KEY_B64`。未签名的开发版无法执行需要有效发布凭证的 Core 任务。

跨仓验证另行使用 `npm run test:paired`，只为测试生成 `.product`。在 WebOS 先构建 Wasm，随后在本仓运行 `node --import tsx --test tests/runtime-contract.test.mjs`。使用 Playwright 的 Chromium 验收命令为 `node --test tests/boot-browser.mjs`，环境变量 `PLAYWRIGHT_MODULE` 和 `CHROMIUM_EXECUTABLE` 可指定本地安装。测试使用临时密钥和合成页面。非同级目录分别设置 `WEBOS_WORKSPACE` 和 `CORE_WORKSPACE`。

WebKernel 的 Runtime Contract 检查验证内核侧 Core 客户端。需要 GitHub Actions 验证完整配对时，在 WebOS 的 Runtime Contract 工作流选择 WebOS 分支，并将 WebKernel 完整提交 SHA 填入 `webkernel_sha`。WebOS PR 已链接对应 WebKernel PR 时会自动验证配对。

## 发布

在 `release` 环境保存 RSA 私钥 Secret `BUILD_SIGNING_PRIVATE_KEY_B64`，使用 PEM 的 Base64。公钥使用 RSA SPKI DER 的 Base64，各用途独立，最少 2048 位。

| 变量 | 用途 |
| --- | --- |
| `CHROME_EXTENSION_PUBLIC_KEY_B64` | 沿用完整工作台扩展 ID |
| `SYSTEM_PUBLIC_KEY_B64` | 系统镜像及稳定通道 |
| `CORE_APP_PUBLIC_KEY_B64` | 应用、驱动适配包和目录 |
| `CORE_RUNTIME_PUBLIC_KEY_B64` | Wasm Core 签名 |
| `CORE_APP_ROTATION_PUBLIC_KEY_B64`、`CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64` | 可选的轮换公钥 |

先发布可验证的系统通道。使用 `npm version <版本> --no-git-tag-version` 同步版本，发布指向 main 历史的稳定版 `v<版本>`。工作流构建签名 ZIP 并下载复核。凭证 schema 4 仅绑定内核提交，项目名为 `webkernel`。将摘要中的首次发布时间和构建 ID 分别新增到 WebOS 的 `releaseWindows` 和 `releaseBuildIds`。Core 的 30 天有效期、运行开关及撤销规则保持不变。

详见[宿主接口](extension/README.md)及[系统镜像协议](https://github.com/Ben8368/WebOS/blob/main/docs/architecture.md)。项目采用 [AGPL-3.0-only](LICENSE)，正式 ZIP 附带许可证。
