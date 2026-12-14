import { compareVersions } from '../lib/core-config';
import { downloadSignedFile, sha256, verifySignedDocument } from '../lib/signed-distribution';
import { releaseSource } from '../lib/release-source';
import { PlatformError } from '../kernel/errors';
import { resolveRuntime } from './runtimes';

declare const __CORE_APP_PUBLIC_KEY_B64__: string;
declare const __CORE_APP_ROTATION_PUBLIC_KEY_B64__: string | undefined;

const catalogUrl = releaseSource.index('registry/catalog.json');
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-z][a-z0-9-]{0,39}$/;
const lifetime = 30 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

export type Entry = { id: string; version: string; title: string; description: string; manifestSha256: string };
export type Catalog = { sequence: number; digest: string; expires: number; apps: Entry[]; revokedManifestDigests: string[] };
export type Artifact = { entry: Entry; manifestText: string; source: string };

async function signedBody(text: string, type: 'app-catalog' | 'app-package') {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  const keys = [__CORE_APP_PUBLIC_KEY_B64__];
  if (typeof __CORE_APP_ROTATION_PUBLIC_KEY_B64__ === 'string' && __CORE_APP_ROTATION_PUBLIC_KEY_B64__) {
    keys.push(__CORE_APP_ROTATION_PUBLIC_KEY_B64__);
  }
  return verifySignedDocument(text, keys, 'core-app-v1', type, '应用');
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
  if (!(issued <= now && expires > now && expires - issued <= lifetime)) {
    throw new PlatformError('CATALOG_EXPIRED', '应用目录有效期无效或已过期。');
  }
  const { sequence, apps, revokedManifestDigests } = document;
  if (!Number.isSafeInteger(sequence) || sequence < 1 || !Array.isArray(apps) || apps.length > 16
    || !apps.every(isEntry) || new Set(apps.map(entry => entry.id)).size !== apps.length
    || !Array.isArray(revokedManifestDigests) || revokedManifestDigests.length > 256
    || new Set(revokedManifestDigests).size !== revokedManifestDigests.length
    || revokedManifestDigests.some(value => typeof value !== 'string' || !digestPattern.test(value))) {
    throw new Error('应用目录字段无效。');
  }
  return { sequence, digest, expires, apps: apps.filter(entry => !revokedManifestDigests.includes(entry.manifestSha256)), revokedManifestDigests };
}

export async function fetchCatalog() {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  const error = '签名应用目录暂不可用。';
  const body = await downloadSignedFile(catalogUrl, 64 * 1024, true, error).catch(cause => {
    throw new PlatformError('CATALOG_UNAVAILABLE', error, { cause });
  });
  return verifyCatalog(body);
}

async function verifyManifest(entry: Entry, manifestText: string, hostVersion: string) {
  if (!isEntry(entry) || await sha256(encoder.encode(manifestText)) !== entry.manifestSha256) {
    throw new PlatformError('ARTIFACT_INVALID', '应用清单与目录中的摘要不一致。');
  }
  const { document } = await signedBody(manifestText, 'app-package');
  const { entry: file, capabilities, minimumHostVersion, dependencies } = document;
  const runtime = resolveRuntime(entry.id, document.runtime, document.hostApiVersion, file?.file, capabilities);
  if (document.id !== entry.id || document.version !== entry.version || !runtime
    || entry.id === 'location-check' && compareVersions(entry.version, '1.1.0') >= 0 && !Array.isArray(dependencies)
    || (dependencies !== undefined && (!Array.isArray(dependencies) || dependencies.length > 4
      || new Set(dependencies).size !== dependencies.length || dependencies.some(value => typeof value !== 'string'
        || !/^[a-z][a-z0-9-]{0,39}$/.test(value))
      || entry.id !== 'location-check' && dependencies.length !== 0
      || entry.id === 'location-check' && (dependencies.length !== 2
        || !dependencies.includes('xhs-adapter') || !dependencies.includes('doubao-adapter'))))
    || typeof minimumHostVersion !== 'string' || !versionPattern.test(minimumHostVersion)
    || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 64 * 1024
    || typeof file.sha256 !== 'string' || !digestPattern.test(file.sha256)) {
    throw new PlatformError('HOST_INCOMPATIBLE', '应用清单字段或宿主 API 无效。');
  }
  if (compareVersions(hostVersion, minimumHostVersion) < 0) {
    throw new PlatformError('HOST_INCOMPATIBLE', '此应用需要更新的 MV3 工作台。');
  }
  return { file: file as { file: string; size: number; sha256: string }, ...runtime,
    dependencies: (dependencies ?? []) as string[] };
}

async function verifySource(source: string, file: { file: string; size: number; sha256: string }) {
  const bytes = encoder.encode(source);
  if (bytes.byteLength !== file.size || await sha256(bytes) !== file.sha256) {
    throw new PlatformError('ARTIFACT_INVALID', '应用脚本的大小或 SHA-256 校验失败。');
  }
}

export async function fetchArtifact(entry: Entry, hostVersion: string) {
  if (!isEntry(entry)) throw new Error('应用目录条目无效。');
  const tag = `app-${entry.id}-v${entry.version}`;
  const error = '应用资源下载失败或来源无效。';
  const manifestText = await downloadSignedFile(releaseSource.asset(tag, 'app-manifest.json'), 8192, false, error);
  const { file, capabilities, read } = await verifyManifest(entry, manifestText, hostVersion);
  const source = await downloadSignedFile(releaseSource.asset(tag, file.file), file.size, false, error);
  await verifySource(source, file);
  read(source);
  return { artifact: { entry, manifestText, source }, capabilities };
}

export async function verifyArtifact(artifact: Artifact, hostVersion: string) {
  const { file, capabilities, read, dependencies } = await verifyManifest(artifact.entry, artifact.manifestText, hostVersion);
  await verifySource(artifact.source, file);
  return { executable: { ...read(artifact.source), dependencies }, capabilities };
}
