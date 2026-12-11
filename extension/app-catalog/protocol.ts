import { isRuntimeAssetSource, readLimited } from '../lib/core-client';
import { compareVersions } from '../lib/core-config';
import { locationAppId, readLocationDefinition } from '../location-check/definition';

declare const __CORE_APP_PUBLIC_KEY_B64__: string;

const repository = 'Ben8368/oai-ads-workflow-core';
const catalogUrl = `https://raw.githubusercontent.com/${repository}/main/registry/catalog.json`;
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-z][a-z0-9-]{0,39}$/;
const lifetime = 30 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export type Entry = { id: string; version: string; title: string; description: string; manifestSha256: string };
export type Capability = 'sample.read' | 'location.check';
export type Catalog = { sequence: number; digest: string; expires: number; apps: Entry[]; revokedManifestDigests: string[] };
export type Artifact = { entry: Entry; manifestText: string; source: string };

export const capabilityLabels: Record<Capability, string> = {
  'sample.read': '读取内置的合成测试数据',
  'location.check': '使用内置网站驱动和签名 Wasm 执行地点核验',
};

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function base64(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !value.length || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error('签名文档的编码无效。');
  }
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function signedBody(text: string, type: 'app-catalog' | 'app-package') {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  const envelope = JSON.parse(text);
  if (envelope?.keyId !== 'core-app-v1') throw new Error('应用签名的密钥标识无效。');
  const body = base64(envelope.body);
  const key = await crypto.subtle.importKey('spki', base64(__CORE_APP_PUBLIC_KEY_B64__),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64(envelope.signature), body)) throw new Error('应用签名验证失败。');
  const document = JSON.parse(decoder.decode(body));
  if (document?.type !== type || document.schemaVersion !== 1) throw new Error('应用签名文档的协议版本无效。');
  return { document, digest: await sha256(body) };
}

function isEntry(entry: any): entry is Entry {
  return typeof entry?.id === 'string' && idPattern.test(entry.id)
    && typeof entry.version === 'string' && versionPattern.test(entry.version)
    && typeof entry.title === 'string' && Boolean(entry.title.trim()) && entry.title.length <= 80
    && typeof entry.description === 'string' && entry.description.length <= 240
    && typeof entry.manifestSha256 === 'string' && digestPattern.test(entry.manifestSha256);
}

function timestamp(value: unknown) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}

export async function verifyCatalog(text: string, now = Date.now()): Promise<Catalog> {
  const { document, digest } = await signedBody(text, 'app-catalog');
  const issued = timestamp(document.issuedAt);
  const expires = timestamp(document.expiresAt);
  if (!(issued <= now && expires > now && expires - issued <= lifetime)) throw new Error('应用目录有效期无效或已过期。');
  const { sequence, apps, revokedManifestDigests } = document;
  if (!Number.isSafeInteger(sequence) || sequence < 1 || !Array.isArray(apps) || apps.length > 16
    || !apps.every(isEntry) || new Set(apps.map(entry => entry.id)).size !== apps.length
    || !Array.isArray(revokedManifestDigests) || revokedManifestDigests.length > 256
    || revokedManifestDigests.some(value => typeof value !== 'string' || !digestPattern.test(value))) {
    throw new Error('应用目录字段无效。');
  }
  return { sequence, digest, expires, apps, revokedManifestDigests };
}

async function download(url: string, maxBytes: number, catalog = false) {
  const response = await fetch(url, {
    credentials: 'omit', cache: 'no-store', redirect: catalog ? 'error' : 'follow', signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Error('无法从 GitHub 读取应用分发文件。'); });
  if (!response.ok || (catalog ? response.url !== catalogUrl : !isRuntimeAssetSource(response.url))) {
    throw new Error(catalog ? '签名应用目录暂不可用。' : '应用资源下载失败或来源无效。');
  }
  return decoder.decode(await readLimited(response, maxBytes, '应用分发文件超过大小限制或无法读取。'));
}

export async function fetchCatalog() {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  return verifyCatalog(await download(catalogUrl, 64 * 1024, true));
}

async function verifyManifest(entry: Entry, manifestText: string, hostVersion: string) {
  if (!isEntry(entry) || await sha256(encoder.encode(manifestText)) !== entry.manifestSha256) {
    throw new Error('应用清单与目录中的摘要不一致。');
  }
  const { document } = await signedBody(manifestText, 'app-package');
  const { entry: file, capabilities, minimumHostVersion } = document;
  const location = entry.id === locationAppId;
  const expectedFile = location ? 'location-check.json' : 'app.js';
  if (document.id !== entry.id || document.version !== entry.version || document.hostApiVersion !== (location ? 2 : 1)
    || typeof minimumHostVersion !== 'string' || !versionPattern.test(minimumHostVersion)
    || file?.file !== expectedFile || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 64 * 1024
    || typeof file.sha256 !== 'string' || !digestPattern.test(file.sha256)
    || !Array.isArray(capabilities) || capabilities.length > 1
    || (location ? capabilities[0] !== 'location.check' : capabilities.some(value => value !== 'sample.read'))) {
    throw new Error('应用清单字段或宿主 API 无效。');
  }
  if (compareVersions(hostVersion, minimumHostVersion) < 0) throw new Error('此应用需要更新的 MV3 工作台。');
  return { file: file as { file: string; size: number; sha256: string }, capabilities: capabilities as Capability[] };
}

async function verifySource(source: string, file: { file: string; size: number; sha256: string }) {
  const bytes = encoder.encode(source);
  if (bytes.byteLength !== file.size || await sha256(bytes) !== file.sha256) throw new Error('应用脚本的大小或 SHA-256 校验失败。');
  if (file.file === 'location-check.json') readLocationDefinition(source);
}

export async function fetchArtifact(entry: Entry, hostVersion: string) {
  const base = `https://github.com/${repository}/releases/download/app-${entry.id}-v${entry.version}`;
  const manifestText = await download(`${base}/app-manifest.json`, 8192);
  const { file, capabilities } = await verifyManifest(entry, manifestText, hostVersion);
  const source = await download(`${base}/${file.file}`, file.size);
  await verifySource(source, file);
  return { artifact: { entry, manifestText, source }, capabilities };
}

export async function verifyArtifact(artifact: Artifact, hostVersion: string) {
  const { file, capabilities } = await verifyManifest(artifact.entry, artifact.manifestText, hostVersion);
  await verifySource(artifact.source, file);
  return capabilities;
}
