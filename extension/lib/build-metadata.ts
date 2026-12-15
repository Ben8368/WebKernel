import { formatReleaseTime } from './release-time.mjs';
import { projectName } from './host-profile';

declare const __BUILD_SIGNING_PUBLIC_KEY_B64__: string;

let metadataPromise: Promise<any> | undefined;
const encoder = new TextEncoder();
const decodeBase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));

export function getBuildMetadata(): Promise<any> {
  metadataPromise ||= fetch(chrome.runtime.getURL('build-meta.json'), { cache: 'no-store' })
    .then(async response => {
      if (!response.ok) throw new Error('无法读取构建信息，请重新生成扩展构建物。');
      return response.json();
    });
  return metadataPromise;
}

export async function getReleaseMetadata(): Promise<any> {
  const meta = await getBuildMetadata();
  if (meta?.schemaVersion !== 3 || meta.projectName !== projectName
    || meta.version !== chrome.runtime.getManifest().version
    || typeof meta.kernelSha !== 'string' || !/^[0-9a-f]{40}$/.test(meta.kernelSha)
    || typeof meta.webosSha !== 'string' || !/^[0-9a-f]{40}$/.test(meta.webosSha)
    || !/^\d+\.\d+\.\d+$/.test(meta.version || '') || !/^github-release-\d+$/.test(meta.buildId || '')
    || !meta.signature || !meta.releasedAt || !meta.expiresAt) {
    throw new Error('请安装 GitHub Release 提供的签名版本后运行核验任务。');
  }
  const releasedAt = Date.parse(meta.releasedAt);
  const expiresAt = Date.parse(meta.expiresAt);
  if (!Number.isFinite(releasedAt) || !Number.isFinite(expiresAt)) throw new Error('扩展发布凭证的时间无效。');
  const now = Date.now();
  if (now < releasedAt) throw new Error(`此扩展版本将于 ${formatReleaseTime(meta.releasedAt)} 生效。`);
  if (now >= expiresAt) throw new Error(`此扩展版本已于 ${formatReleaseTime(meta.expiresAt)} 到期，请更新扩展。`);
  if (!__BUILD_SIGNING_PUBLIC_KEY_B64__) throw new Error('缺少内置的发布签名公钥，请重新构建扩展。');
  const signed = {
    schemaVersion: meta.schemaVersion,
    projectName: meta.projectName,
    version: meta.version,
    buildId: meta.buildId,
    releasedAt: meta.releasedAt,
    expiresAt: meta.expiresAt,
    kernelSha: meta.kernelSha,
    webosSha: meta.webosSha,
  };
  let valid = false;
  try {
    const key = await crypto.subtle.importKey('spki', decodeBase64(__BUILD_SIGNING_PUBLIC_KEY_B64__),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeBase64(meta.signature), encoder.encode(JSON.stringify(signed)));
  } catch { valid = false; }
  if (!valid) throw new Error('扩展发布凭证签名无效。');
  return meta;
}
