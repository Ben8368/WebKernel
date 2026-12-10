# AutoOAI 扩展源码

本目录是 MV3 扩展的 TypeScript 源码和静态资源。`npm run build` 将 TypeScript 入口编译为 JavaScript，并只把运行所需的资源复制到 `dist/AutoOAI/`。

提示词生成和回复解析在本地运行的签名 Rust/Wasm 运行时中完成，运行时由 `oai-ads-workflow-core` 的 GitHub Releases 分发。扩展读取公开运行开关和对应版本的 Release，验证 RSA 签名的运行清单，校验 Wasm 的 SHA-256 与 ABI，然后在不提供任何 Chrome API 或网络 import 的情况下运行该模块。

未签名的开发构建仅用于查看界面；使用核心引擎需要安装 GitHub Release 提供的签名版本。
