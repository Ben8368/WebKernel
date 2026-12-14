# WebKernel 扩展宿主

`background-entry.ts` 连接通用 IPC、运行状态和组装期服务入口。`background.ts` 只管理工作台标签页。用户态入口由 WebOS 提供，内核不得导入任何具体应用、驱动或 React 组件。

`kernel/permissions.ts` 管理可选浏览器授权，`kernel/registry.ts` 按应用声明管理受限沙箱能力。`<all_urls>` 仅供用户主动开启；不会注册全站常驻脚本。`offscreen` 用于经授权复制诊断，文档用完关闭。

`kernel/workspace-ipc.ts` 只接受扩展自身工作台顶层文档；沙箱只能通过绑定本次安装身份的 MessageChannel 调用经注册方法。`kernel/task-runtime.ts` 和 `kernel/power.ts` 提供恢复闹钟、串行执行、任务租约及调度策略。`app-catalog/` 验签、检查版本、撤销和当前授权。`lib/core-client.ts` 只提供已核验的 ABI 调用，业务请求由 WebOS 构造。

沙箱能力按签名清单、应用当前授权和浏览器权限逐次检查。`system.platform` 仅返回操作系统与架构。`system.cpu`、`system.displays` 和 `downloads.active` 分别返回逻辑处理器数、显示器数和当前扩展正在进行的下载数。显示器数量需要可选权限 `system.display`。沙箱无法通过这些接口获取标签页内容、下载地址或执行脚本。

构建和测试见[仓库首页](../README.md)。
