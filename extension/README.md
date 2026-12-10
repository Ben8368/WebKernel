# AutoOAI 扩展源码

本目录是 MV3 扩展的 TypeScript 源码和静态资源。`npm run build` 将 TypeScript 入口编译为 JavaScript，并只把运行所需的资源复制到 `dist/AutoOAI/`。

独立工作台的桌面外壳、下载 APP、文件管理 APP 与共享资源来自 uNAS 提交 `c169bf06885e4e6d5d7ec449d9ca3a9acf8b1420`，集中存放在 `unas/`。扩展图标激活 `workspace.html`。

原地点核验和 Core 客户端源码供后续接入。工作台构建产物使用 uNAS 前端入口。
