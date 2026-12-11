# AutoOAI 扩展源码

本目录是 MV3 扩展的 TypeScript 源码和静态资源。`npm run build` 将 TypeScript 入口编译为 JavaScript，并只把运行所需的资源复制到 `dist/AutoOAI/`。

AutoOAI 工作台源码集中在 `auto-oai/`。扩展图标激活 `workspace.html`，桌面图标按需加载设置工作区、应用中心和下载 APP。

运行状态面板通过 Core 客户端检查签名运行时。原地点核验流程源码保留供后续接入。构建产物只包含当前工作台所需的入口和资源。
