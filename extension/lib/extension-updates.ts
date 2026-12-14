import { compareVersions, readCoreConfig } from './core-config';
import { extensionReleasePage } from './release-source';

const publishedLeaseMs = 30 * 24 * 60 * 60 * 1000;
const versionPattern = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/;

export function findRegisteredUpdate(
  currentVersion: string,
  minimumVersion: string,
  releaseWindows: Record<string, unknown>,
  now = Date.now(),
) {
  let newest = currentVersion;
  for (const [version, releasedAt] of Object.entries(releaseWindows)) {
    if (!versionPattern.test(version) || version.split('.').some(part => Number(part) > 65535)
      || compareVersions(version, newest) <= 0 || compareVersions(version, minimumVersion) < 0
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
  return findRegisteredUpdate(chrome.runtime.getManifest().version, config.minimumExtensionVersion, config.releaseWindows);
}
