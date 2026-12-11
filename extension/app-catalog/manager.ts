import { fetchArtifact, fetchCatalog, verifyArtifact, type Artifact, type Capability, type Catalog, type Entry } from './protocol';

export type InstalledApp = Artifact & { enabled: boolean; grants: Capability[] };
export type InstalledSnapshot = { apps: InstalledApp[]; sequence: number; digest: string; revoked: string[] };
export const appStorageKey = 'autoOaiAppCatalogV1';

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

export function assertCatalogAdvance(previous: Pick<InstalledSnapshot, 'sequence' | 'digest'>, catalog: Catalog) {
  if (catalog.sequence < previous.sequence || catalog.sequence === previous.sequence && catalog.digest !== previous.digest) {
    throw new Error('应用目录版本已回退，或同一序号包含不同内容。');
  }
  if (catalog.expires <= Date.now()) throw new Error('应用目录已过期。');
}

export async function refreshCatalog(): Promise<Catalog> {
  const catalog = await fetchCatalog();
  await appLock(async () => {
    const state = await installedApps();
    assertCatalogAdvance(state, catalog);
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
  const caps = await verifyArtifact(artifact, hostVersion());
  if (caps.some(cap => !granted.includes(cap))) throw new Error('应用所需权限未获授权。');
  const catalog = await refreshCatalog();
  return appLock(async () => {
    const state = await installedApps();
    assertCatalogAdvance(state, catalog);
    const { id, manifestSha256 } = artifact.entry;
    if (state.revoked.includes(manifestSha256) || !catalog.apps.some(entry => entry.id === id && entry.manifestSha256 === manifestSha256)) {
      throw new Error('应用目录已变化，请刷新后再安装。');
    }
    const previous = state.apps.find(app => app.entry.id === id);
    if (!previous && state.apps.length >= 16) throw new Error('已达到应用安装数量上限。');
    if (previous?.entry.version === artifact.entry.version && previous.entry.manifestSha256 !== manifestSha256) {
      throw new Error('同一应用版本的签名清单已改变。');
    }
    const entry = catalog.apps.find(item => item.id === id);
    const next = { ...artifact, entry, enabled: previous?.enabled ?? true, grants: caps };
    state.apps = [...state.apps.filter(app => app.entry.id !== id), next];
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
  const state = await installedApps();
  assertCatalogAdvance(state, catalog);
  const installed = state.apps.find(item => item.entry.id === id);
  const artifact = pinned ?? installed;
  if (!installed?.enabled || !artifact || artifact.entry.id !== id || state.revoked.includes(artifact.entry.manifestSha256)) {
    throw new Error('应用已停用、卸载或撤销。');
  }
  const capabilities = await verifyArtifact(artifact, hostVersion());
  if (capabilities.some(capability => !installed.grants.includes(capability))) throw new Error('应用所需权限未获授权。');
  return { app: { ...artifact, enabled: true, grants: installed.grants }, capabilities, expires: catalog.expires };
}
