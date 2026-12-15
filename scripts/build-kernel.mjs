import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { formatReleaseTime } from '../extension/lib/release-time.mjs';
import { releaseProject } from '../extension/lib/release-project.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(projectRoot, 'extension');
const distDir = resolve(projectRoot, 'dist');
const packageJson = JSON.parse(await readFile(resolve(projectRoot, 'package.json'), 'utf8'));
const artifactName = packageJson.artifactName;
const releaseTag = 'v' + packageJson.version;
const isRelease = process.argv.includes('--release');
const releaseLengthMs = 30 * 24 * 60 * 60 * 1000;

if (typeof artifactName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(artifactName)) {
  throw new Error('package.json artifactName must be a valid build directory name.');
}
if (
  !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(packageJson.version) ||
  packageJson.version.split('.').some((part) => Number(part) > 65535) ||
  packageJson.version === '0.0.0'
) {
  throw new Error('package.json version must be a Chrome-compatible MAJOR.MINOR.PATCH.');
}

const meta = {
  schemaVersion: 4,
  projectName: releaseProject(false),
  version: packageJson.version,
  buildId: '',
  releasedAt: '',
  expiresAt: '',
  signature: '',
};

const manifest = JSON.parse(await readFile(resolve(sourceDir, 'manifest.json'), 'utf8'));
manifest.version = packageJson.version;
function readKey(name, required = false) {
  const value = process.env[name];
  if (!value && !required) return '';
  if (!value) throw new Error('缺少 ' + name);
  const key = createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
  if (
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails.modulusLength < 2048 ||
    key.export({ type: 'spki', format: 'der' }).toString('base64') !== value
  )
    throw new Error('公钥格式无效 ' + name);
  return value;
}
const identity = readKey('CHROME_EXTENSION_PUBLIC_KEY_B64', isRelease);
if (identity) manifest.key = identity;
const keys = {
  SYSTEM: readKey('SYSTEM_PUBLIC_KEY_B64', isRelease),
  CORE_APP: readKey('CORE_APP_PUBLIC_KEY_B64', isRelease),
  CORE_APP_ROTATION: readKey('CORE_APP_ROTATION_PUBLIC_KEY_B64'),
  CORE_RUNTIME: isRelease ? readKey('CORE_RUNTIME_PUBLIC_KEY_B64', true) : '',
  CORE_RUNTIME_ROTATION: isRelease ? readKey('CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64') : '',
  BUILD_SIGNING: '',
};
if (isRelease) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, BUILD_SIGNING_PRIVATE_KEY_B64 } = process.env;
  if (GITHUB_EVENT_NAME !== 'release' || !GITHUB_EVENT_PATH) {
    throw new Error('Release packaging requires the GitHub release.published event.');
  }
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const release = event.release;
  const releasedAt = Date.parse(release?.published_at);
  if (
    event.action !== 'published' ||
    release?.draft !== false ||
    release.prerelease !== false ||
    release.tag_name !== releaseTag ||
    !Number.isSafeInteger(release.id) ||
    release.id < 1 ||
    !Number.isFinite(releasedAt)
  ) {
    throw new Error(`A published stable GitHub Release tagged ${releaseTag} is required.`);
  }
  const expiresAt = releasedAt + releaseLengthMs;
  const now = Date.now();
  if (releasedAt > now || now >= expiresAt) throw new Error('GitHub Release is outside its 30-day lease.');

  if (!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '')) throw new Error('需要完整的 GITHUB_SHA。');
  meta.buildId = 'github-release-' + release.id;
  meta.kernelSha = process.env.GITHUB_SHA;
  meta.releasedAt = new Date(releasedAt).toISOString();
  meta.expiresAt = new Date(expiresAt).toISOString();
  const privateKey = createPrivateKey(Buffer.from(BUILD_SIGNING_PRIVATE_KEY_B64, 'base64'));
  if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails.modulusLength < 2048)
    throw new Error('发布签名密钥无效。');
  keys.BUILD_SIGNING = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  const { signature, ...fields } = meta;
  meta.signature = sign('RSA-SHA256', Buffer.from(JSON.stringify(fields)), privateKey).toString('base64');
}
const peers = [identity, ...Object.values(keys), readKey('CORE_DRIVER_PUBLIC_KEY_B64')].filter(Boolean);
if (new Set(peers).size !== peers.length || (keys.CORE_APP_ROTATION && !keys.CORE_APP))
  throw new Error('签名密钥和扩展身份必须相互独立。');

const outputDir = resolve(distDir, artifactName);
await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(resolve(sourceDir, 'icons'), resolve(outputDir, 'icons'), { recursive: true });
for (const path of [
  'boot/workspace.html',
  'boot/workspace.css',
  'boot/guest.html',
  'hal/offscreen.html',
  'app-catalog/app-sandbox.html',
]) {
  await cp(resolve(sourceDir, path), resolve(outputDir, path.split('/').at(-1)));
}
const workspaceHtml = resolve(outputDir, 'workspace.html');
await writeFile(workspaceHtml, (await readFile(workspaceHtml, 'utf8')).replace('__WEBKERNEL_VERSION__', packageJson.version));
const { metafile } = await build({
  absWorkingDir: projectRoot,
  outdir: outputDir,
  bundle: true,
  minify: true,
  metafile: true,
  target: 'chrome120',
  platform: 'browser',
  format: 'iife',
  charset: 'utf8',
  tsconfig: 'tsconfig.kernel.json',
  entryPoints: {
    background: 'extension/background-entry.ts',
    workspace: 'extension/boot/workspace.ts',
    guest: 'extension/boot/guest.ts',
    offscreen: 'extension/hal/offscreen-page.ts',
    'app-sandbox': 'extension/app-catalog/sandbox-page.ts',
  },
  define: Object.fromEntries(
    Object.entries(keys).map(([name, value]) => ['__' + name + '_PUBLIC_KEY_B64__', JSON.stringify(value)]),
  ),
});
if (Object.keys(metafile.inputs).some((path) => !path.startsWith('extension/') || path.includes('standalone/'))) {
  throw new Error('内核包含未许可的组装输入。');
}
await writeFile(resolve(outputDir, 'build-meta.json'), JSON.stringify(meta, null, 2) + '\n');
await writeFile(resolve(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('已构建 WebKernel', packageJson.version, relative(projectRoot, outputDir));
if (isRelease) {
  console.log('发布时间 ' + formatReleaseTime(meta.releasedAt));
  console.log('授权到期 ' + formatReleaseTime(meta.expiresAt));
}

if (!isRelease) {
  // 预览只打包引导面板，不依赖扩展接口，也不会发起安装请求。
  const preview = await build({
    stdin: {
      contents: "import { initial,demo } from './presentation'; initial(); demo();",
      resolveDir: resolve(sourceDir, 'boot'),
    },
    write: false,
    bundle: true,
    minify: true,
    charset: 'utf8',
    format: 'iife',
    platform: 'browser',
  });
  const html = await readFile(resolve(outputDir, 'workspace.html'), 'utf8');
  const css = await readFile(resolve(outputDir, 'workspace.css'), 'utf8');
  await writeFile(
    resolve(distDir, 'BootDemo.html'),
    html
      .replace('<link rel="stylesheet" href="workspace.css">', () => '<style>' + css + '</style>')
      .replace(
        '<script src="workspace.js"></script>',
        () => '<script>' + preview.outputFiles[0].text + '</script>',
      ),
  );
}
