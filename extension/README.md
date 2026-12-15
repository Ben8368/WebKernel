# WebKernel 扩展宿主

`background-entry.ts` 连接通用 IPC、运行状态和签名系统服务入口。`background.ts` 只管理工作台标签页。用户态入口由 WebOS 提供，内核不得导入任何具体应用、驱动或 React 组件。

`kernel/permissions.ts` 管理可选浏览器授权，`kernel/registry.ts` 按应用声明管理受限沙箱能力。`<all_urls>` 仅供用户主动开启；不会注册全站常驻脚本。`offscreen` 承载隔离后台服务并复用同一文档复制诊断。

`kernel/workspace-ipc.ts` 只接受扩展自身工作台顶层文档；沙箱只能通过绑定本次安装身份的 MessageChannel 调用经注册方法。`kernel/task-runtime.ts` 和 `kernel/power.ts` 提供恢复闹钟、串行执行、任务租约及调度策略。`app-catalog/` 验签、检查版本、撤销和当前授权。`lib/core-client.ts` 只提供已核验的 ABI 调用，业务请求由 WebOS 构造。

沙箱能力按签名清单、应用当前授权和浏览器权限逐次检查。`system.platform` 仅返回操作系统与架构。`system.cpu`、`system.displays` 和 `downloads.active` 分别返回逻辑处理器数、显示器数和当前扩展正在进行的下载数。显示器数量需要可选权限 `system.display`。沙箱无法通过这些接口获取标签页内容、下载地址或执行脚本。

构建和测试见[仓库首页](../README.md)。

## 系统调用与实例

`kernel/registry.ts` 的 `syscalls` 列出每个方法的版本、应用能力、浏览器权限、输入和输出。SDK 3 请求使用 `version: 1` 与 `input`，旧应用沿用 `args`。两种请求共用调用表和每次运行的资源集合。只有当前实例能读取和释放自己打开的句柄。

`kernel/instances.ts` 在每个工作台文档内按应用 ID 管理实例，重复启动会失败。每次运行分配新实例 ID。停止会通知子任务，并按登记的反向顺序释放资源。已提交给浏览器的操作不会自动回滚。挂起只在只读分组的组间检查点生效。工作台关闭后按已保存的结果恢复，不重放普通脚本。

`hal/matrix.ts` 提供受信接口 `capabilityMatrix()`。矩阵标记宿主支持的最低 Chrome 版本、当前平台、清单声明、当前授权、接口存在性和实现范围。接口存在不保证能调用。站点访问还需独立核验目标来源。矩阵不返回访问过的站点、用户数据或授权来源列表，也不向应用授予权限。

矩阵中的「调用版本」按 [Chrome 扩展 API 参考](https://developer.chrome.com/docs/extensions/reference/api) 中各方法的 Promise 返回值或所用字段标注。文档定位使用 Chrome 106 的文档 ID，离屏文档查询使用 Chrome 116 的运行上下文接口，30 秒闹钟沿用宿主下限 Chrome 120。未找到明确记录的版本留空。实际可用性仍以对应平台运行时探测和当前授权为准。

工作台通过 `@kernel/instances` 查询当前文档的受信窗口和沙箱，通过 `kernel.status` 获取后台任务快照。最小化仅标记窗口挂起，后台任务不会随窗口关闭而停止。任务的暂停命令先持久化检查点，再中止本次执行。重复恢复合并为一次，退出时释放租约。实例标识只在当前进程有效。

## 历史独立宿主与平台范围

工作台向后台的 `workflow.checkpoint` 提交只读分组结果。后台核对检查点版本、应用摘要、已完成前缀与目录有效期，在安装锁内写入。Worker 重启后重新握手，响应丢失时由用户核对进度后续跑。输入原文不写入检查点。

选择「后台处理」时，独立宿主使用 `offscreen` 权限创建短期离屏文档，承载需要 DOM 的隔离沙箱。每次只接收一组文本，仅读取 `input.text`，不提供其他系统调用。后台逐组验签，任务结束后关闭离屏文档。关闭发起页面不会撤销已开始的后台运行。

| 接口 | 适用范围 | 当前行为 |
| --- | --- | --- |
| `chrome.debugger` | CDP 诊断需要额外调试权限与明确目标 | 默认禁用，清单未申请权限，应用调用不可用 |
| `runtime.connectNative` | 桌面浏览器还需用户安装本机宿主及指定扩展身份 | 默认禁用，未注册本机宿主或授予权限 |
| 其他浏览器 | 仅验收具备本项目 MV3 接口的 Chromium 构建 | 未验证的浏览器不宣称兼容，缺失能力拒绝调用 |

在 WebKernel 根目录运行 `node --import tsx scripts/syscall-types.mjs`，从调用表生成配对 WebOS 的 `sdk/syscall.d.ts`。修改方法或字段后运行 `node --import tsx --test tests/runtime-contract.test.mjs` 核对声明。独立构建无需 WebOS 源码。
