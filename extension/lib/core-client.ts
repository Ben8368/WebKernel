import { compareVersions, loadCoreConfig } from './core-config';
import { getReleaseMetadata } from './build-metadata';
import { releaseSource } from './release-source';
import { PlatformError } from '../kernel/errors';

declare const __CORE_RUNTIME_PUBLIC_KEY_B64__: string;
declare const __CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__: string | undefined;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const decodeBase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));
export type CoreIdentity = { wasmHash: string; coreVersion: string };
type CoreRuntime = CoreIdentity & { exports: any };
let runtimeCache: CoreRuntime | undefined;

export const isRuntimeAssetSource = releaseSource.acceptsAsset;

export async function readLimited(response: Response, limit: number, message: string): Promise<ArrayBuffer> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error(message);
  if (!response.body) throw new Error(message);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error(message);
    }
    chunks.push(value);
  }
  const buffer = new ArrayBuffer(size);
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return buffer;
}

export async function verifyRuntimeSignature(manifestBytes: ArrayBuffer, signature: string): Promise<boolean> {
  const current = __CORE_RUNTIME_PUBLIC_KEY_B64__;
  const next = typeof __CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__ === 'string' ? __CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__ : '';
  if (!current || !signature.trim()) return false;
  for (const entry of next ? [current, next] : [current]) {
    try {
      const key = await crypto.subtle.importKey('spki', decodeBase64(entry),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeBase64(signature.trim()), manifestBytes)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function validateManifest(manifest: any, tagName: string): boolean {
  if (manifest?.schemaVersion !== 1 || manifest.abiVersion !== 1
    || manifest.tagName !== tagName || manifest.coreVersion !== tagName.slice(1)
    || !/^v\d+\.\d+\.\d+$/.test(tagName)) return false;
  const wasmUrl = releaseSource.asset(tagName, 'core.wasm');
  const legacyUrl = `https://github.com/Ben8368/oai-ads-workflow-core/releases/download/${tagName}/core.wasm`;
  if (![wasmUrl, legacyUrl].includes(manifest.wasm?.url) || !/^[a-f\d]{64}$/.test(manifest.wasm.sha256)
    || !Number.isSafeInteger(manifest.wasm.size) || manifest.wasm.size < 1 || manifest.wasm.size > 20 * 1024 * 1024) return false;
  return true;
}

async function instantiateCore(coreVersion: string): Promise<CoreRuntime> {
  const tagName = `v${coreVersion}`;
  const manifestUrl = releaseSource.asset(tagName, 'runtime-manifest.json');
  const manifestResponse = await fetch(manifestUrl, { credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(12000) });
  if (!manifestResponse.ok || !isRuntimeAssetSource(manifestResponse.url)) throw new Error('Core 运行清单下载失败或来源无效。');
  const manifestBytes = await readLimited(manifestResponse, 64 * 1024, 'Core 运行清单超过大小限制或不可读取。');
  const signatureUrl = releaseSource.asset(tagName, 'runtime-manifest.sig');
  const signatureResponse = await fetch(signatureUrl, { credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(12000) });
  if (!signatureResponse.ok || !isRuntimeAssetSource(signatureResponse.url)) throw new Error('Core 运行清单签名下载失败或来源无效。');
  const signatureBytes = await readLimited(signatureResponse, 2048, 'Core 运行清单签名超过大小限制。');
  const signature = decoder.decode(signatureBytes);
  if (!await verifyRuntimeSignature(manifestBytes, signature)) {
    throw new PlatformError('SIGNATURE_INVALID', 'Core 运行清单签名无效。');
  }
  const manifest = JSON.parse(decoder.decode(manifestBytes));
  if (!validateManifest(manifest, tagName)) throw new Error('Core 运行清单内容无效。');
  if (typeof manifest.minimumExtensionVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.minimumExtensionVersion)) throw new Error('Core 最低扩展版本字段无效。');
  if (compareVersions(chrome.runtime.getManifest().version, manifest.minimumExtensionVersion) < 0) throw new Error('Core 要求更新版本的扩展。');
  if (runtimeCache?.wasmHash === manifest.wasm.sha256) {
    if (runtimeCache.coreVersion !== manifest.coreVersion) throw new Error('Core Wasm 版本或 ABI 自检失败。');
    return runtimeCache;
  }
  const wasmResponse = await fetch(releaseSource.asset(tagName, 'core.wasm'), { credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!wasmResponse.ok) throw new Error(`Core Wasm 下载失败 (HTTP ${wasmResponse.status})。`);
  if (!isRuntimeAssetSource(wasmResponse.url)) throw new Error('Core Wasm 下载来源无效。');
  const wasm = await readLimited(wasmResponse, manifest.wasm.size, 'Core Wasm 超过清单大小或不可读取。');
  if (wasm.byteLength !== manifest.wasm.size || wasm.byteLength > 20 * 1024 * 1024) throw new Error('Core Wasm 大小校验失败。');
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', wasm))].map(x => x.toString(16).padStart(2, '0')).join('');
  if (digest !== manifest.wasm.sha256) throw new Error('Core Wasm SHA-256 校验失败。');
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const exports: any = instance.exports;
  if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports.alloc !== 'function'
    || typeof exports.process !== 'function' || typeof exports.output_len !== 'function' || typeof exports.dealloc !== 'function') {
    throw new Error('Core Wasm ABI 不兼容，请更新扩展。');
  }
  const version = callCore(exports, { op: 'version' });
  if (version?.abiVersion !== 1 || version?.coreVersion !== coreVersion) throw new Error('Core Wasm 版本或 ABI 自检失败。');
  runtimeCache = { exports, wasmHash: manifest.wasm.sha256, coreVersion: manifest.coreVersion };
  return runtimeCache;
}

function callCore(exports: any, request: Record<string, unknown>): any {
  const input = encoder.encode(JSON.stringify(request));
  const inputPtr = exports.alloc(input.length);
  new Uint8Array(exports.memory.buffer, inputPtr, input.length).set(input);
  const outputPtr = exports.process(inputPtr, input.length);
  const outputLength = exports.output_len();
  exports.dealloc(inputPtr, input.length);
  if (outputLength > 300_000) { exports.dealloc(outputPtr, outputLength); throw new Error('Core 返回内容超过限制。'); }
  const output = decoder.decode(new Uint8Array(exports.memory.buffer, outputPtr, outputLength));
  exports.dealloc(outputPtr, outputLength);
  return JSON.parse(output);
}

async function checkedRuntime(expected?: CoreIdentity): Promise<CoreRuntime> {
  const config = await loadCoreConfig();
  const meta = await getReleaseMetadata();
  const registered = config.releaseWindows[meta.version];
  if (registered !== meta.releasedAt || Date.parse(meta.expiresAt) !== Date.parse(registered) + 30 * 24 * 60 * 60 * 1000) {
    throw new Error('此扩展版本尚未登记或签名租期与 Core 配置不符。');
  }
  if (config.revokedBuildIds.includes(meta.buildId)) throw new Error('此扩展发布的授权已撤销。');
  const version = expected?.coreVersion ?? config.latestCoreVersion;
  if (compareVersions(version, config.minimumCoreVersion) < 0) throw new Error('Core 版本已过旧，请重新加载扩展后重试。');
  const runtime = await instantiateCore(version);
  if (expected && runtime.wasmHash !== expected.wasmHash) throw new Error('任务记录的 Core 摘要与发布资产不一致。');
  return runtime;
}

export async function assertCoreReady(expected?: CoreIdentity): Promise<CoreIdentity> {
  const { coreVersion, wasmHash } = await checkedRuntime(expected);
  return { coreVersion, wasmHash };
}

export async function getCorePrompt(place: string, token: string, expected?: CoreIdentity): Promise<string> {
  const result = callCore((await checkedRuntime(expected)).exports, { op: 'prompt', place, token });
  if (typeof result?.prompt !== 'string' || !result.prompt) throw new Error('Core 没有生成有效提示词。');
  return result.prompt;
}

export async function parseCoreReply(text: string, token: string, expected?: CoreIdentity): Promise<any[] | null> {
  const result = callCore((await checkedRuntime(expected)).exports, { op: 'parse', text, token });
  return Array.isArray(result) ? result : null;
}
