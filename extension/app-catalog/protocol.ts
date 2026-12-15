import { compareVersions } from '../lib/core-config';
import { downloadSignedFile, sha256, verifySignedDocument } from '../lib/signed-distribution';
import { releaseSource } from '../lib/release-source';
import { PlatformError } from '../kernel/errors';
import { resolveRuntime, supportsRuntime } from './runtimes';
import { workflowHost } from '../lib/host-profile';

declare const __CORE_APP_PUBLIC_KEY_B64__: string;
declare const __CORE_APP_ROTATION_PUBLIC_KEY_B64__: string | undefined;

const catalogUrl = releaseSource.index('registry/catalog.json');
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-z][a-z0-9-]{0,39}$/;
const lifetime = 30 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

declare const __STANDALONE__: boolean;
type Host = 'standalone' | 'full';
const host: Host = typeof __STANDALONE__ !== 'undefined' && __STANDALONE__ ? 'standalone' : 'full';
type Requirements = {
  minimumHostVersion: string; runtime: string; hostApiVersion: number; capabilities: string[]; hosts: Host[];
};
export type TextControl = 'trim' | 'unique';
type View = { version: 1; placeholder: string; rows: number };
export type Entry = { id: string; version: string; title: string; description: string; manifestSha256: string; wpkSha256?: string; requirements?: Requirements; view?: View; controls?: TextControl[] };
export type Workspace = { kernelApi: 1; osApi: 1; title: string; apps: string[] };
export type Catalog = { workspace?: Workspace; sequence: number; digest: string; expires: number; apps: Entry[]; revokedManifestDigests: string[] };
export type Artifact = { entry: Entry; manifestText: string; source: string };

async function signedBody(text: string, type: 'app-catalog' | 'app-package') {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  const keys = [__CORE_APP_PUBLIC_KEY_B64__];
  if (typeof __CORE_APP_ROTATION_PUBLIC_KEY_B64__ === 'string' && __CORE_APP_ROTATION_PUBLIC_KEY_B64__) {
    keys.push(__CORE_APP_ROTATION_PUBLIC_KEY_B64__);
  }
  return verifySignedDocument(text, keys, 'core-app-v1', type, '应用');
}

function isRequirements(value: any): value is Requirements {
  return typeof value?.minimumHostVersion === 'string' && versionPattern.test(value.minimumHostVersion)
    && typeof value.runtime === 'string' && /^[a-z][a-z-]{0,39}$/.test(value.runtime)
    && Number.isSafeInteger(value.hostApiVersion) && value.hostApiVersion > 0
    && Array.isArray(value.hosts) && value.hosts.length > 0 && value.hosts.length <= 2
    && new Set(value.hosts).size === value.hosts.length && value.hosts.every(name => name === 'standalone' || name === 'full')
    && Array.isArray(value.capabilities) && value.capabilities.length <= 16
    && new Set(value.capabilities).size === value.capabilities.length
    && value.capabilities.every(name => typeof name === 'string' && /^[a-z][a-z0-9.]{0,63}$/.test(name));
}

function capabilityIssue(capabilities: string[], minimumHostVersion: string, target: Host) {
  if (capabilities.some(name => name === 'vfs.app' || name.startsWith('events.')) && compareVersions(minimumHostVersion, '0.2.5') < 0) {
    return '文件与事件接口需要声明最低宿主版本 v0.2.5 或更高。';
  }
  if (capabilities.includes('input.text') && compareVersions(minimumHostVersion, '0.2.5') < 0) {
    return 'input.text 需要声明最低宿主版本 v0.2.5 或更高。';
  }
  if (target === 'standalone') {
    const missing = capabilities.filter(name => ['downloads.active', 'system.idle', 'system.displays', 'events.tabs', 'events.downloads', 'events.navigation', 'events.network'].includes(name));
    if (missing.length) return '独立宿主不支持 ' + missing.join('、') + '。';
  }
}

export function incompatibility(entry: Entry, version: string, target: Host = host): string | undefined {
  const req = entry.requirements;
  if (req === undefined) return; // 旧目录仍在下载清单后完整验证。
  if (!isRequirements(req)) return '应用兼容性声明无效。';
  const supportedWorkflow = workflowHost && ['workflow', 'site-adapter'].includes(req.runtime);
  if (!req.hosts.includes(target) || target === 'standalone' && req.runtime !== 'javascript' && !supportedWorkflow) {
    return target === 'standalone' ? '此应用需要完整版工作台。' : '此应用需要独立宿主。';
  }
  if (compareVersions(version, req.minimumHostVersion) < 0) return `需要宿主 v${req.minimumHostVersion} 或更高版本，当前为 v${version}。`;
  const issue = capabilityIssue(req.capabilities, req.minimumHostVersion, target);
  if (issue) return issue;
  if (!supportsRuntime(entry.id, req.runtime, req.hostApiVersion, req.capabilities)) {
    return `宿主不支持 ${req.runtime} API ${req.hostApiVersion} 或所需能力（${req.capabilities.join('、') || '无'}）。`;
  }
}

function isEntry(entry: any): entry is Entry {
  return typeof entry?.id === 'string' && idPattern.test(entry.id)
    && typeof entry.version === 'string' && versionPattern.test(entry.version)
    && typeof entry.title === 'string' && Boolean(entry.title.trim()) && entry.title.length <= 80
    && typeof entry.description === 'string' && entry.description.length <= 240
    && typeof entry.manifestSha256 === 'string' && digestPattern.test(entry.manifestSha256)
    && (entry.wpkSha256 === undefined || typeof entry.wpkSha256 === 'string' && digestPattern.test(entry.wpkSha256))
    && (entry.requirements === undefined || isRequirements(entry.requirements))
    && (entry.controls === undefined || (entry.view && Array.isArray(entry.controls) && entry.controls.length <= 2
      && new Set(entry.controls).size === entry.controls.length && entry.controls.every(name => name === 'trim' || name === 'unique')))
    && (entry.view === undefined || (entry.view?.version === 1 && entry.requirements?.capabilities.includes('input.text')
      && Object.keys(entry.view).every(key => ['version', 'placeholder', 'rows'].includes(key))
      && typeof entry.view.placeholder === 'string' && !!entry.view.placeholder.trim() && entry.view.placeholder.length <= 120
      && Number.isInteger(entry.view.rows) && entry.view.rows >= 2 && entry.view.rows <= 10));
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
  if (!Number.isSafeInteger(sequence) || sequence < 1 || !Array.isArray(apps) || apps.length > 128
    || !apps.every(isEntry) || new Set(apps.map(entry => entry.id)).size !== apps.length
    || !Array.isArray(revokedManifestDigests) || revokedManifestDigests.length > 256
    || new Set(revokedManifestDigests).size !== revokedManifestDigests.length
    || revokedManifestDigests.some(value => typeof value !== 'string' || !digestPattern.test(value))) {
    throw new Error('应用目录字段无效。');
  }
  const visible = apps.filter(entry => !revokedManifestDigests.includes(entry.manifestSha256));
  const { workspace } = document;
  if (workspace !== undefined) {
    const ids = new Set(visible.map(entry => entry.id));
    if (workspace?.kernelApi !== 1 || workspace.osApi !== 1 || typeof workspace.title !== 'string'
      || !workspace.title.trim() || workspace.title.length > 80 || !Array.isArray(workspace.apps)
      || workspace.apps.length > ids.size || new Set(workspace.apps).size !== workspace.apps.length
      || workspace.apps.some(id => !ids.has(id))) {
      throw new PlatformError('HOST_INCOMPATIBLE', '工作台入口或 API 版本无效。');
    }
    // 旧宿主只消费 apps。工作流入口必须由相同目录签名，并具备本地绑定。
    if (workflowHost && workspace.workflows !== undefined) {
      const group = workspace.workflows;
      if (!Array.isArray(group) || group.length > ids.size || new Set(group).size !== group.length
        || group.some(id => workspace.apps.includes(id) || !visible.some(entry => entry.id === id
          && entry.requirements?.hosts.includes('standalone')
          && ['workflow', 'site-adapter'].includes(entry.requirements.runtime)))) {
        throw new PlatformError('HOST_INCOMPATIBLE', '工作流入口无效。');
      }
      workspace.apps = [...workspace.apps, ...group];
    }
  }
  return { sequence, digest, expires, apps: visible, revokedManifestDigests, ...(workspace && { workspace }) };
}

export async function fetchCatalog() {
  if (!__CORE_APP_PUBLIC_KEY_B64__) throw new Error('此构建未配置 Core 应用签名公钥。');
  const error = '签名应用目录暂不可用。';
  const body = await downloadSignedFile(catalogUrl, 256 * 1024, true, error).catch(cause => {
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
  const req = entry.requirements;
  if (host === 'standalone' && document.runtime !== 'javascript' && (document.runtime !== undefined || document.hostApiVersion !== 1)
    && (!workflowHost || !req || !['workflow', 'site-adapter'].includes(req.runtime))) {
    throw new PlatformError('HOST_INCOMPATIBLE', '缺少受信工作流声明。');
  }
  if (req && (req.minimumHostVersion !== minimumHostVersion || req.runtime !== document.runtime
    || req.hostApiVersion !== document.hostApiVersion || JSON.stringify(req.capabilities) !== JSON.stringify(capabilities))) {
    throw new PlatformError('ARTIFACT_INVALID', '目录兼容性声明与签名清单不符。');
  }
  const reason = incompatibility(entry, hostVersion);
  if (reason) throw new PlatformError('HOST_INCOMPATIBLE', reason);
  const runtime = resolveRuntime(entry.id, entry.version, document.runtime, document.hostApiVersion,
    file?.file, capabilities, dependencies === undefined ? [] : dependencies);
  if (document.id !== entry.id || document.version !== entry.version || !runtime
    || typeof minimumHostVersion !== 'string' || !versionPattern.test(minimumHostVersion)
    || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 64 * 1024
    || typeof file.sha256 !== 'string' || !digestPattern.test(file.sha256)) {
    throw new PlatformError('HOST_INCOMPATIBLE', '应用清单字段或宿主 API 无效。');
  }
  const issue = !req && capabilityIssue(capabilities, minimumHostVersion, host);
  if (issue) throw new PlatformError('HOST_INCOMPATIBLE', issue);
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
  const reason = incompatibility(entry, hostVersion);
  if (reason) throw new PlatformError('HOST_INCOMPATIBLE', reason);
  const tag = `app-${entry.id}-v${entry.version}`;
  const error = '应用资源下载失败或来源无效。';
  if (entry.wpkSha256) {
    const text = await downloadSignedFile(releaseSource.asset(tag,entry.id + '.wpk'),160*1024,false,error);
    if (await sha256(encoder.encode(text)) !== entry.wpkSha256) throw new Error('WPK 摘要不匹配。');
    const {schemaVersion,manifestText,source} = JSON.parse(text);
    if (schemaVersion !== 1 || typeof manifestText !== 'string' || manifestText.length > 8192 || typeof source !== 'string') throw new Error('WPK 格式错误。');
    const artifact = {entry,manifestText,source};
    const { capabilities } = await verifyArtifact(artifact,hostVersion);
    return {artifact,capabilities};
  }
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
