import { requireAppGrants, type Capability } from '../kernel/capabilities';
import { PlatformError } from '../kernel/errors';
import { workflowHost } from '../lib/host-profile';
import { canBatch, type TextCheckpoint } from '../kernel/text-workflow';
import { fetchArtifact, fetchCatalog, incompatibility, verifyArtifact, type Artifact, type Catalog, type Entry } from './protocol';

export type InstalledApp = Artifact & { enabled: boolean; grants: Capability[]; batch?: TextCheckpoint };
export type InstalledSnapshot = { apps: InstalledApp[]; sequence: number; digest: string; revoked: string[] };
declare const __STANDALONE__: boolean;
const standalone = typeof __STANDALONE__ !== 'undefined' && __STANDALONE__;
export const appStorageKey = typeof __STANDALONE__ !== 'undefined' && __STANDALONE__ ? 'kernel:catalog:v1' : 'autoOaiAppCatalogV1';

export async function installedApps(): Promise<InstalledSnapshot> {
  const result = await chrome.storage.local.get(appStorageKey);
  return (result[appStorageKey] as InstalledSnapshot | undefined) ?? { apps: [], sequence: 0, digest: '', revoked: [] };
}

function save(state: InstalledSnapshot) {
  return chrome.storage.local.set({ [appStorageKey]: state });
}

function appLock<T>(callback: () => Promise<T>): Promise<T> {
  return navigator.locks.request(appStorageKey, callback);
}

function hostVersion() { return chrome.runtime.getManifest().version; }

type DirectoryState = { apps: Pick<InstalledApp, 'entry' | 'enabled' | 'grants'>[]; revoked: string[] };
function directoryView(state: InstalledSnapshot): DirectoryState {
  return { apps: state.apps.map(({ entry, enabled, grants }) => ({ entry, enabled, grants })), revoked: state.revoked };
}

// 只发布安装元数据。先订阅再首读，逐次传递撤权，防止旧首读复活已失效实例。
export const appDirectory = {
  incompatibility: (entry: Entry) => incompatibility(entry, hostVersion()),
  observe(apply: (state?: DirectoryState) => void, failed?: (error: unknown) => void) {
    let initial = true;
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area !== 'local' || !Object.hasOwn(changes, appStorageKey)) return;
      initial = false;
      const state = changes[appStorageKey].newValue as InstalledSnapshot | undefined;
      apply(state && directoryView(state));
    }
    chrome.storage.onChanged.addListener(changed);
    void installedApps().then(state => { if (initial) apply(directoryView(state)); }, error => { if (initial) failed?.(error); });
    return () => {
      initial = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  },
};

export function assertCatalogAdvance(previous: Pick<InstalledSnapshot, 'sequence' | 'digest'>, catalog: Catalog) {
  if (catalog.sequence < previous.sequence || catalog.sequence === previous.sequence && catalog.digest !== previous.digest) {
    throw new PlatformError('CATALOG_ROLLBACK', '应用目录版本已回退，或同一序号包含不同内容。');
  }
  if (catalog.expires <= Date.now()) throw new PlatformError('CATALOG_EXPIRED', '应用目录已过期。');
}

function assertRetainedRevocations(state: InstalledSnapshot, catalog: Catalog) {
  if (state.revoked.some(digest => !catalog.revokedManifestDigests.includes(digest))) {
    throw new PlatformError('CATALOG_ROLLBACK', '新应用目录缺少已生效的撤销记录。');
  }
}

export async function refreshCatalog(): Promise<Catalog> {
  const catalog = await fetchCatalog();
  await appLock(async () => {
    const state = await installedApps();
    assertCatalogAdvance(state, catalog);
    assertRetainedRevocations(state, catalog);
    if (catalog.sequence !== state.sequence) {
      await save({ ...state, sequence: catalog.sequence, digest: catalog.digest, revoked: catalog.revokedManifestDigests });
    }
  });
  return catalog;
}

export async function prepareApp(entry: Entry) {
  return fetchArtifact(entry, hostVersion());
}

export type InstallCandidate = Awaited<ReturnType<typeof prepareApp>>;

export async function installApp(candidate: InstallCandidate, granted: Capability[]) {
  const { artifact } = candidate;
  const { capabilities } = await verifyArtifact(artifact, hostVersion());
  requireAppGrants(capabilities, granted);
  const catalog = await refreshCatalog();
  return appLock(async () => {
    const state = await installedApps();
    assertCatalogAdvance(state, catalog);
    const { id, manifestSha256 } = artifact.entry;
    const entry = catalog.apps.find(item => item.id === id && item.manifestSha256 === manifestSha256);
    if (!entry || state.revoked.includes(manifestSha256) || standalone && !catalog.workspace?.apps.includes(id)) {
      throw new PlatformError('APP_UNAVAILABLE', '应用目录已变化，请刷新后再安装。');
    }
    if (entry.version !== artifact.entry.version || JSON.stringify(entry.requirements) !== JSON.stringify(artifact.entry.requirements)) {
      throw new PlatformError('APP_UNAVAILABLE', '应用兼容性声明已变化，请刷新后再安装。');
    }
    const previous = state.apps.find(app => app.entry.id === id);
    if (!previous && state.apps.length >= 128) throw new Error('已达到应用安装数量上限。');
    if (previous?.entry.version === artifact.entry.version && previous.entry.manifestSha256 !== manifestSha256) {
      throw new Error('同一应用版本的签名清单已改变。');
    }
    const next = { entry, source: artifact.source, manifestText: artifact.manifestText, enabled: previous?.enabled ?? true,
      grants: capabilities, batch: previous?.entry.manifestSha256 === manifestSha256 ? previous.batch : undefined };
    await save({ ...state, apps: [...state.apps.filter(app => app.entry.id !== id), next] });
  });
}

// 在安装锁内提交，卸载或换版与检查点写入不会互相覆盖。清除本地结果不依赖网络。
export function saveBatch(entry: Entry, expected: number, update?: { batch: TextCheckpoint; catalogDigest: string; expires: number }) {
  return appLock(async () => {
    const state = await installedApps();
    const app = state.apps.find(item => item.entry.id === entry.id);
    if (!app || app.entry.manifestSha256 !== entry.manifestSha256 || (app.batch?.results.length ?? 0) !== expected) {
      throw new Error('应用或进度已改变，请刷新后重试。');
    }
    if (update) {
      const { batch, catalogDigest, expires } = update;
      if (!app.enabled || !canBatch(app.grants) || state.revoked.includes(entry.manifestSha256)
        || state.digest !== catalogDigest || !(expires > Date.now()) || batch.manifestSha256 !== entry.manifestSha256
        || batch.results.length !== expected + 1 || app.batch && app.batch.inputSha256 !== batch.inputSha256) {
        throw new Error('分组运行授权或进度已失效。');
      }
      app.batch = batch;
    } else delete app.batch;
    await save(state);
  });
}

export async function setAppState(id: string, action: 'enable' | 'disable' | 'remove') {
  const catalog = action === 'enable' ? await refreshCatalog() : undefined;
  return appLock(async () => {
    const state = await installedApps();
    const app = state.apps.find(item => item.entry.id === id);
    if (!app) throw new Error('应用已卸载。');
    if (catalog) {
      assertCatalogAdvance(state, catalog);
      if (state.revoked.includes(app.entry.manifestSha256)) throw new Error('该版本已被撤销。');
    }
    if (action === 'remove') state.apps = state.apps.filter(item => item !== app);
    else app.enabled = action === 'enable';
    await save(state);
  });
}

export async function authorizeLaunch(id: string, pinned?: Artifact) {
  const catalog = await refreshCatalog();
  return appLock(async () => {
    const state = await installedApps();
    assertCatalogAdvance(state, catalog);
    const installed = state.apps.find(item => item.entry.id === id);
    const artifact = pinned ?? installed;
    if (!installed?.enabled || !artifact || artifact.entry.id !== id || state.revoked.includes(artifact.entry.manifestSha256)) {
      throw new PlatformError('APP_UNAVAILABLE', '应用已停用、卸载或撤销。');
    }
    const current = catalog.apps.find(entry => entry.id === id && entry.manifestSha256 === artifact.entry.manifestSha256);
    // 仅受信后台的只读恢复会传入已固定的签名包，仍需当前入口、授权及撤销检查。
    const runtime = pinned?.entry.requirements?.runtime;
    const recovery = workflowHost && (runtime === 'workflow' || runtime === 'site-adapter')
      && catalog.apps.some(entry => entry.id === id && entry.requirements?.runtime === runtime
        && !incompatibility(entry, hostVersion()));
    if (standalone && (!catalog.workspace?.apps.includes(id) || !current && !recovery
      || state.revoked.includes(installed.entry.manifestSha256))) {
      throw new PlatformError('APP_UNAVAILABLE', '工作台入口已更新，请刷新目录。');
    }
    const verified = await verifyArtifact(current ? { ...artifact, entry: current } : artifact, hostVersion());
    if (verified.executable.runtime === 'workflow') {
      const missing = verified.executable.dependencies.filter(dependency => {
        const app = state.apps.find(item => item.entry.id === dependency);
        return !app?.enabled || state.revoked.includes(app.entry.manifestSha256);
      });
      if (missing.length) throw new PlatformError('APP_UNAVAILABLE', `请先在应用中心安装并启用依赖应用：${missing.join('、')}。`);
    }
    if (catalog.expires <= Date.now()) throw new PlatformError('CATALOG_EXPIRED', '应用目录已过期。');
    requireAppGrants(verified.capabilities, installed.grants);
    return { app: { ...artifact, enabled: true, grants: installed.grants }, ...verified, expires: catalog.expires, catalogDigest: standalone ? catalog.digest : undefined };
  });
}
