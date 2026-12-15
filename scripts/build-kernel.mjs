import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'dist/WebKernel');
const release = process.argv.includes('--release');
const { version } = JSON.parse(await readFile(resolve(root, 'package.json')));
if (!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(version) || version === '0.0.0'
    || version.split('.').some(n => Number(n) > 65535)) throw new Error('版本无效。');

function publicKey(name, required) {
  const data = process.env[name];
  if (!data && !required) return '';
  if (!data) throw new Error('缺少 ' + name);
  const key = createPublicKey({ key: Buffer.from(data, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'rsa' || key.export({ format: 'der', type: 'spki' }).toString('base64') !== data) {
    throw new Error('公钥格式无效。');
  }
  return data;
}

const active = publicKey('CORE_APP_PUBLIC_KEY_B64', release);
const rotation = publicKey('CORE_APP_ROTATION_PUBLIC_KEY_B64', false);
const identity = publicKey('KERNEL_EXTENSION_PUBLIC_KEY_B64', release);
const keys = [active, rotation, identity].filter(Boolean);
if (keys.length !== new Set(keys).size || rotation && !active) throw new Error('独立宿主与应用签名密钥必须分离。');
let published;
if (release) {
  if (process.env.GITHUB_EVENT_NAME !== 'release' || !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '')) {
    throw new Error('需要正式发布事件。');
  }
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH));
  const item = event.release;
  published = Date.parse(item?.published_at);
  if (event.action !== 'published' || item?.draft !== false || item.prerelease !== false
    || item.tag_name !== 'kernel-v' + version || !Number.isSafeInteger(item.id) || item.id < 1
    || !Number.isFinite(published) || published > Date.now()) throw new Error('独立宿主发布事件无效。');
  if (!process.env.CHROME_EXTENSION_PUBLIC_KEY_B64 || identity === process.env.CHROME_EXTENSION_PUBLIC_KEY_B64) throw new Error('独立宿主不能覆盖 WebOS 的扩展 ID。');
}

const base = JSON.parse(await readFile(resolve(root, 'extension/manifest.json')));
const manifest = {
  manifest_version: 3, name: 'WebKernel', version, minimum_chrome_version: base.minimum_chrome_version,
  description: '签名应用的独立运行环境', ...(identity && { key: identity }),
  background: base.background, icons: base.icons, action: { default_title: '打开 WebKernel', default_icon: base.icons },
  sandbox: base.sandbox, content_security_policy: {
    ...base.content_security_policy, extension_pages: "script-src 'self'; object-src 'none';",
  },
  permissions: ['offscreen', 'alarms', 'storage', 'system.cpu', 'system.memory'], host_permissions: base.host_permissions,
};

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(resolve(root, 'extension/icons'), resolve(out, 'icons'), { recursive: true });
for (const path of ['standalone/batch.html', 'standalone/workspace.html', 'standalone/workspace.css', 'app-catalog/app-sandbox.html']) {
  await cp(resolve(root, 'extension', path), resolve(out, path.split('/').at(-1)));
}
const { metafile } = await build({
  absWorkingDir: root, outdir: out, tsconfig: 'tsconfig.kernel.json', bundle: true, metafile: true,
  platform: 'browser', target: 'chrome120', format: 'iife', minify: true, charset: 'utf8',
  entryPoints: {
    background: 'extension/standalone/background.ts', batch: 'extension/standalone/batch.ts', workspace: 'extension/standalone/workspace.ts',
    'app-sandbox': 'extension/app-catalog/sandbox-page.ts',
  },
  define: {
    __STANDALONE__: 'true',
    __CORE_APP_PUBLIC_KEY_B64__: JSON.stringify(active),
    __CORE_APP_ROTATION_PUBLIC_KEY_B64__: JSON.stringify(rotation),
  },
});
if (Object.keys(metafile.inputs).some(path => !path.startsWith('extension/'))) throw new Error('独立宿主包含外部源码。');
await writeFile(resolve(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('已构建独立宿主 WebKernel ' + version);

if (release) {
  const privateKey = createPrivateKey(Buffer.from(process.env.BUILD_SIGNING_PRIVATE_KEY_B64, 'base64'));
  const signer = createPublicKey(privateKey);
  if (privateKey.asymmetricKeyType !== 'rsa' || keys.includes(signer.export({ format: 'der', type: 'spki' }).toString('base64'))) {
    throw new Error('发布签名密钥必须独立。');
  }
  await cp(resolve(root, 'LICENSE'), resolve(out, 'LICENSE'));
  await writeFile(resolve(out, 'build.json'), JSON.stringify({ version, kernelApi: 1, kernelSha: process.env.GITHUB_SHA }));
  const files = {};
  for (const path of (await readdir(out, { recursive: true, withFileTypes: true }))
    .filter(item => item.isFile()).map(item => resolve(item.parentPath, item.name)).sort()) {
    files['WebKernel/' + relative(out, path).split(sep).join('/')] = await readFile(path);
  }
  const zip = zipSync(files, { mtime: new Date(published) });
  const signature = sign('RSA-SHA256', zip, privateKey);
  if (!verify('RSA-SHA256', zip, signer, signature)) throw new Error('发布资产签名校验失败。');
  const file = resolve(root, 'dist/WebKernel-v' + version + '.zip');
  await writeFile(file, zip);
  await writeFile(file + '.sig', signature);
}
