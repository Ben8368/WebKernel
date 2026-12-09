# AutoOAI Extension

This folder contains the TypeScript source and static assets for the MV3 extension. `npm run build` compiles the TypeScript entry points to JavaScript and copies only runtime assets into `dist/AutoOAI/`.

Prompt generation and reply parsing run locally in the signed Rust/Wasm runtime distributed by the `oai-ads-workflow-core` GitHub Releases. The extension fetches the public runtime switch and latest stable release, verifies the RSA-signed manifest, validates the Wasm SHA-256 and ABI, then runs the module without Chrome API or network imports.

The unsigned development build is for UI inspection. A signed GitHub Release is required to use the core engine.
