# WebVPS 扩展源码

本目录是 MV3 扩展的 TypeScript 源码和静态资源。`npm run build` 将 TypeScript 入口编译为 JavaScript，并只把运行所需的资源复制到 `dist/WebVPS/`。

WebVPS 工作台源码集中在 `auto-oai/`。扩展图标激活 `workspace.html`，桌面自带「应用中心」，安装后按需加载由 WebOS 管理的应用。在 `shell/apps/appRegistry.tsx` 注册的应用默认使用 `DesktopWindow` 和 `shared/styles/shell/windows.css` 的白色窗口模板。

运行状态面板通过 Core 客户端检查签名运行时。地点核验的后台流程和历史数据兼容逻辑保留。扩展通过 GitHub Releases 分发，用户解压后通过 Chrome 开发者模式加载。项目不计划上架 Chrome 网上应用店。
