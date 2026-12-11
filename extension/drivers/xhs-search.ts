import { downloadSignedFile, sha256, verifySignedDocument } from '../lib/signed-distribution';

declare const __CORE_DRIVER_PUBLIC_KEY_B64__: string;
const repository = 'Ben8368/oai-ads-workflow-core';
const catalogUrl = `https://raw.githubusercontent.com/${repository}/main/registry/drivers.json`;
const releaseUrl = `https://github.com/${repository}/releases/download`;
const keyId = 'core-driver-v1';
const id = 'xhs-search';
const storageKey = 'autoOaiDriverCatalogV1';
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const maxLifetime = 30 * 24 * 60 * 60 * 1000;

export type DriverIdentity = { id: 'xhs-search'; version: string; sha256: string };
export type SearchDriver = { identity: DriverIdentity; expires: number; card: string; cover: string };
type Fence = { sequence: number; digest: string; expires: number; enabled: boolean; revokedDigests: string[] };

function timestamp(value: unknown) {
  const date = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(date) && new Date(date).toISOString() === value ? date : NaN;
}

export async function verifyDriverCatalog(text: string, key: string, now = Date.now()) {
  const { document, digest } = await verifySignedDocument(text, key, keyId, 'driver-catalog', '驱动');
  const { sequence, issuedAt, expiresAt, driver, revokedDigests } = document;
  const issued = timestamp(issuedAt);
  const expires = timestamp(expiresAt);
  if (!Number.isSafeInteger(sequence) || sequence < 1 || !(issued <= now && expires > now && expires - issued <= maxLifetime)
    || !Array.isArray(revokedDigests) || revokedDigests.length > 256
    || new Set(revokedDigests).size !== revokedDigests.length || !revokedDigests.every(value => typeof value === 'string' && digestPattern.test(value))
    || driver !== null && (driver?.id !== id || typeof driver.version !== 'string' || !versionPattern.test(driver.version)
      || typeof driver.sha256 !== 'string' || !digestPattern.test(driver.sha256))) {
    throw new Error('签名驱动目录字段或有效期无效。');
  }
  return {
    driver: driver as DriverIdentity | null,
    fence: { sequence, digest, expires, enabled: driver !== null && !revokedDigests.includes(driver.sha256), revokedDigests } as Fence,
  };
}

export async function verifySearchDriver(text: string, key: string, identity: DriverIdentity, expires: number): Promise<SearchDriver> {
  if (await sha256(new TextEncoder().encode(text)) !== identity.sha256) throw new Error('驱动摘要与目录不一致。');
  const { document } = await verifySignedDocument(text, key, keyId, 'site-driver', '驱动');
  const { card, cover } = document.selectors ?? {};
  const validSelector = (value: unknown) => typeof value === 'string' && value.length <= 500 && Boolean(value.trim());
  if (document.id !== id || document.version !== identity.version || document.origin !== 'https://www.xiaohongshu.com'
    || document.operation !== 'read-search-covers' || !validSelector(card) || !validSelector(cover)) {
    throw new Error('签名驱动与内置只读接口不兼容。');
  }
  return { identity, expires, card, cover };
}

export async function resolveSearchDriver(): Promise<SearchDriver | undefined> {
  const key = typeof __CORE_DRIVER_PUBLIC_KEY_B64__ === 'undefined' ? '' : __CORE_DRIVER_PUBLIC_KEY_B64__;
  if (!key) return undefined;
  const catalogText = await downloadSignedFile(catalogUrl, 24 * 1024, true, '签名驱动目录暂不可用。');
  const { fence, driver } = await verifyDriverCatalog(catalogText, key);
  await navigator.locks.request(storageKey, async () => {
    const result = await chrome.storage.local.get(storageKey);
    const previous = result[storageKey] as Fence | undefined;
    if (previous && (previous.sequence > fence.sequence || previous.sequence === fence.sequence && previous.digest !== fence.digest
      || previous.revokedDigests.some(digest => !fence.revokedDigests.includes(digest)))) {
      throw new Error('签名驱动目录已回退、序号冲突或撤销记录被移除。');
    }
    if (previous?.sequence !== fence.sequence) await chrome.storage.local.set({ [storageKey]: fence });
  });
  if (!driver || !fence.enabled) throw new Error('没有可用的签名小红书驱动。');
  const text = await downloadSignedFile(`${releaseUrl}/driver-${id}-v${driver.version}/driver.json`, 8192, false,
    '签名驱动下载失败或来源无效。');
  return verifySearchDriver(text, key, driver, fence.expires);
}

export async function requireCurrentSearchDriver(driver: SearchDriver) {
  const result = await chrome.storage.local.get(storageKey);
  const fence = result[storageKey] as Fence | undefined;
  if (!fence?.enabled || Date.now() >= Math.min(driver.expires, fence.expires) || fence.revokedDigests.includes(driver.identity.sha256)) {
    throw new Error('小红书驱动已过期或撤销。');
  }
}
