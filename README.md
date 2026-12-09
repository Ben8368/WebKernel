# AutoOAI 0.1.0（网页适配初版）

小红书公开搜索结果 → 前 5 张有效图文笔记封面 → 豆包多图视觉核验 → 本地记录 / CSV 导出。

## 安装（Chrome 120 或更高）

1. 在 GitHub Releases 的 Assets 下载 `AutoOAI-v<版本>.zip` 并解压。
2. 打开 `chrome://extensions/`，开启「开发者模式」，选择「加载已解压的扩展程序」，指定包含 `manifest.json` 的目录。
3. 固定「AutoOAI」。打开任意支持扩展注入的 HTTPS 网页，点击工具栏图标，在网页右上角打开浮窗。再次点击图标、点击浮窗外部或按 Esc 可收起。更新时，将新 ZIP 的内容解压到原扩展目录，在扩展管理页点击重新加载，以保留扩展 ID 和本机任务记录。

每个正式版本自 GitHub 发布时间起可用 30 天。核心仓库转为 Private、核心服务停用或无法联机确认状态时，核验任务暂停。已保存的结果仍可在浮窗查看和导出。

扩展每次调用核心 API 前，都会从公开 core 仓库读取 JSON 运行配置。仓库或配置不可访问、配置不兼容，或配置中的 `enabled` 被设为 `false` 时，核验暂停。[公开运行配置](https://github.com/Ben8368/oai-ads-workflow-core/blob/main/runtime-config.json)

## 发布

1. 在 MV3 仓库设置 Actions variables `CORE_API_URL`（Worker 的 HTTPS origin）和 `CHROME_EXTENSION_PUBLIC_KEY_B64`（Chrome 扩展 RSA SPKI 公钥，DER 格式做 Base64；每次发布复用同一公钥）。Chrome 公钥可从 [Chrome 开发者后台](https://developer.chrome.com/docs/extensions/reference/manifest/key) 取得。
2. 在 MV3 仓库设置 Actions secret `BUILD_SIGNING_PRIVATE_KEY_B64`（发布签名 RSA PEM 私钥，整份文件做 Base64）。将对应的 PEM 公钥做 Base64 后配置给 core。发布签名密钥和 Chrome 扩展标识使用各自的密钥对。
3. 更新 `package.json` 的版本，使用对应的 `v<版本>` Tag 发布正式 GitHub Release。Actions 读取发布时间，签署凭证，使用 Windows 打 ZIP 并上传到 Assets。该工作流需要 GitHub 允许在发布后追加附件。构建失败时可重跑原 Actions 运行，沿用原发布时间。
4. 将 Actions 摘要中的版本及发布时间新增到 core 的 `RELEASE_WINDOWS` 后部署。用构建日志中的 `Extension origin` 配置 core 的 `ALLOWED_EXTENSION_ORIGINS`。完成登记后，符合仓库和租期条件的 ZIP 即可运行。

ZIP 只打包 `extension/` 下的客户端文件。GitHub 自动生成的 Source code 归档包含 MV3 仓库对应 Tag 下的文件。核心算法和 Worker 代码保存在独立的 core 仓库。

## 使用

- 在「核验任务」中点击「打开两平台登录」，使用自己的小红书及豆包账户正常登录；首次登录、验证码必须由你自己处理。
- 导入 XLSX / UTF-8 CSV / TXT，或粘贴地点（每行一个）。XLSX 读取首个工作表，CSV/XLSX 优先读取地点、地点名称、目的地、地址、place、location、name、address 列；如果没有这些列名，第一列按无表头数据读取。支持普通未加密 XLSX，不支持旧版 XLS。队列上限500个地点；单文件上限20 MB。
- 先用一个公开地点测试。确认你拥有使用、传输图片的权限并符合两平台规则后勾选确认框，点击「开始 / 继续」。
- 扩展依次打开搜索结果、读取封面图片、打开豆包聊天、填入5张图和结构化提示词、发送并读取严格匹配任务编号的回复。地点之间默认8秒，顺序执行，不并发。请保留启动浮窗的原网页标签。任务执行期间请勿手动编辑扩展创建的网页。
- 第一版将「前5张」定义为搜索页面 DOM 顺序前5个不同的有效图文笔记封面（不是每篇笔记的所有内页图），尽量过滤视频、广告、重复URL。平台瀑布流的视觉排列、个性化排序可能与 DOM 顺序不同；广告或视频的标记若变化，需要维护适配器。
- 找不到恰好5张可用图片、检测到限制、上传状态不确定或找不到合法回复时暂停，不补造结果、不绕过限制。
- 在「任务与结果」中展开查看图片和核验结果，或导出 CSV（Excel 可打开）。CSV 每张图一行，记录地点、状态、编号、匹配判断、可信程度、原因、笔记链接、封面链接、会话链接和错误。
- 点击「暂停」会在下一检查点停止，已经发出的请求无法撤销；发送前发生错误可重置待修复；发送后中断的任务标为「需核对发送状态」。可先点击「读取已有豆包回复」（只读），或核对后明确选择重新验证。收起浮窗后，任务继续运行。刷新、关闭或离开启动浮窗的网页会中断当前运行，本地队列可恢复。

## 网页兼容性与排错

本版本依据公开的网页结构线索编写，不是小红书或豆包官方产品。两平台登录后的当前 DOM、上传控件、附件预览、账号/地区差异尚未完成真实端到端联调。不能保证即装即跑。豆包若不提供可由网页事件触发的多文件输入，或拒绝合成事件，本版会暂停，不使用私有接口或绕过手段。

浮窗右上角「扩展设置 → 网页适配」支持 CSS 选择器配置：

- 小红书卡片和封面选择器：F12 检查实际 `section.note-item` 或相关卡片元素；封面应位于笔记链接内，不能选头像。
- 豆包输入框、发送按钮：F12 检查 textarea/contenteditable、发送按钮实际 `aria-label` 或 `data-testid`；发送按钮必须与输入框同一容器。若无法自动识别，设置包含输入框、附件与发送按钮的最小容器选择器。
- 附件预览：推荐配置准确的单张附件容器选择器；默认采用明确的删除附件按钮或输入区缩略图数量估计，不能保证所有 UI 版本正确。确保预览一张计数一次；上传必须显示5张并稳定3次检查才发送。
- 回复区域：设置 AI 回复正文选择器。回复必须有准确任务编号、5个独立编号和 END 标记；不符合格式则保留为待核对，不自动重发。
- 若浏览器控制台报错，可在 `chrome://extensions/` 查看扩展错误或检查浮窗，优先检查登录、站点权限及选择器。网页适配设置仅用于定位正常网页上的控件。

## 权限与数据

使用 Chrome activeTab、storage、scripting、tabs 权限。点击工具栏图标时，扩展临时获得当前网页的浮窗注入权限。核验过程中访问指定的小红书、豆包、图片 CDN、GitHub 原始文件和核心 API。GitHub 请求只读取公开配置。无需导出 Cookie 或密码。地点及豆包回复会发送到配置的核心 API；地点、链接、任务和结果也保存在本机 Chrome storage.local。图片临时读取到内存并提交给豆包（部分较大图/AVIF 会重新编码为 JPEG，保留可见内容，不主动移除水印；重新编码可能丢失原始元数据）。不会保存原图文件。核心算法服务可在服务端停用；任务要求联网，无法访问时会停止。豆包会按其服务规则处理所提交的地点与图片。仅用于授权图片和公开地点，不识别或跟踪个人、不推断私人住址。搜索到图片不等于获得版权。AI 视觉判断只能辅助筛选，不能证明拍摄位置。

## 检查记录

- `npm test` 使用 Node.js 内置测试运行器，覆盖客户端数据处理和发布构建规则。
- 真实账号环境的小红书搜索、豆包上传、发送和回复读取仍需联调。正式批量前先用一个地点验证。

开发使用 `npm run build` 生成未签名的 `dist/AutoOAI/`，可加载检查浮窗和本地数据功能。`npm run package` 由 Release 工作流运行，使用 `release.published` 事件和发布配置。

`extension/overlay.js` 在网页中挂载浮窗，`extension/panel.*` 负责界面与任务编排，`extension/adapters/` 适配网页，`extension/lib/workflow-data.js` 处理队列和文件，`extension/lib/core-client.js` 调用 core。每个地点开始前和发送前调用 `/v1/status`，上传前调用 `/v1/prompt`，读取结果时调用 `/v1/parse`。

参考资料：
- Chrome 扩展 MV3：https://developer.chrome.com/docs/extensions/
- 小红书用户协议：请在官方网站查看适用于你的版本。
- 豆包网页结构的公开线索：https://github.com/zynieie/doubao-playwright-skill （参考其公开网页控件说明，本项目独立编写。）
