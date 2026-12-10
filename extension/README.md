# AutoOAI 扩展源码

本目录是 MV3 扩展的 TypeScript 源码和静态资源。`npm run build` 将 TypeScript 入口编译为 JavaScript，并只把运行所需的资源复制到 `dist/AutoOAI/`。

独立工作台沿用 uNAS 提交 `c169bf06885e4e6d5d7ec449d9ca3a9acf8b1420` 的桌面外壳，源码集中在 `unas/`。扩展图标激活 `workspace.html`，桌面图标按需加载设置工作区和下载 APP。

原地点核验和 Core 客户端源码供后续接入。构建产物只包含当前工作台所需的入口和资源。
