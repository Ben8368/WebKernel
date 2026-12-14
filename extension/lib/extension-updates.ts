import { compareVersions, readCoreConfig } from './core-config';
import { extensionReleasePage } from './release-source';

const publishedLeaseMs = 30 * 24 * 60 * 60 * 1000;
const versionPattern = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/;

interface UpdateConfig {
  minimumExtensionVersion: string;
  releaseWindows: Record<string, unknown>;
  releaseBuildIds?: Record<string, unknown>;
  revokedBuildIds: string[];
}

export function findRegisteredUpdate(currentVersion: string, config: UpdateConfig, now = Date.now()) {
  const { minimumExtensionVersion, releaseWindows, releaseBuildIds, revokedBuildIds } = config;
  // 旧配置不含版本与构建的对应关系，无法确认撤销状态时不提示更新。
  if (!releaseBuildIds || typeof releaseBuildIds !== 'object' || Array.isArray(releaseBuildIds)) return;
  const revoked = new Set(revokedBuildIds);
  let newest = currentVersion;
  for (const [version, releasedAt] of Object.entries(releaseWindows)) {
    const buildId = releaseBuildIds[version];
    if (typeof buildId !== 'string' || !/^github-release-[1-9]\d*$/.test(buildId) || revoked.has(buildId)) continue;
    if (!versionPattern.test(version) || version.split('.').some(part => Number(part) > 65535)
      || compareVersions(version, newest) <= 0 || compareVersions(version, minimumExtensionVersion) < 0
      || typeof releasedAt !== 'string') continue;
    const published = Date.parse(releasedAt);
    if (!Number.isFinite(published) || new Date(published).toISOString() !== releasedAt
      || published > now || published + publishedLeaseMs <= now) continue;
    newest = version;
  }
  if (newest !== currentVersion) return { version: newest, releasePage: extensionReleasePage(newest) };
}

export async function checkExtensionUpdate() {
  const config = await readCoreConfig();
  return findRegisteredUpdate(chrome.runtime.getManifest().version, config);
}
