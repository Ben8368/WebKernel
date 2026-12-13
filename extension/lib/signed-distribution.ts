import { isRuntimeAssetSource, readLimited } from './core-client';
import { PlatformError } from '../kernel/errors';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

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

export async function verifySignedDocument(text: string, publicKey: string | readonly string[], keyId: string, type: string, label: string) {
  const envelope = JSON.parse(text);
  if (envelope?.keyId !== keyId) throw new PlatformError('SIGNATURE_INVALID', `${label}签名的密钥标识无效。`);
  const body = base64(envelope.body);
  const signature = base64(envelope.signature);
  for (const encoded of typeof publicKey === 'string' ? [publicKey] : publicKey) {
    const key = await crypto.subtle.importKey('spki', base64(encoded),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, body)) continue;
    const document = JSON.parse(decoder.decode(body));
    if (document?.type !== type || document.schemaVersion !== 1) throw new Error(`${label}签名文档的协议版本无效。`);
    return { document, digest: await sha256(body) };
  }
  throw new PlatformError('SIGNATURE_INVALID', `${label}签名验证失败。`);
}

export async function downloadSignedFile(url: string, maxBytes: number, index: boolean, error: string) {
  const response = await fetch(url, {
    credentials: 'omit', cache: 'no-store', redirect: index ? 'error' : 'follow', signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Error(error); });
  if (!response.ok || (index ? response.url !== url : !isRuntimeAssetSource(response.url))) throw new Error(error);
  return decoder.decode(await readLimited(response, maxBytes, '签名分发文件超过大小限制或无法读取。'));
}
