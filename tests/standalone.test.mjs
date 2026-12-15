import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { build } from 'esbuild';
import { unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';

test('浏览器能力诊断保留最新权限状态，展开后刷新仍保持展开', async t => {
  const [{ outputFiles: [bundle] }, html] = await Promise.all([
    build({
      entryPoints: ['extension/standalone/workspace.ts'], tsconfig: 'tsconfig.kernel.json',
      bundle: true, write: false, format: 'iife', define: { __CORE_APP_PUBLIC_KEY_B64__: '""' },
    }),
    readFile('extension/standalone/workspace.html', 'utf8'),
  ]);
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  t.after(() => window.close());
  const events = new window.EventTarget();
  const platformReads = [];
  let permissions = [];
  window.navigator.locks = { request: async (_key, callback) => callback() };
  Object.assign(window, {
    TextEncoder, TextDecoder,
    chrome: {
      runtime: {
        getManifest: () => ({ version: '0.2.5', minimum_chrome_version: '120', optional_permissions: ['idle'] }),
        getPlatformInfo: () => {
          const read = Promise.withResolvers();
          platformReads.push(read);
          return read.promise;
        },
        sendMessage: async ({ requestId, method }) => ({
          requestId, bootId: 'boot', protocolVersion: 1, ok: true,
          result: method === 'kernel.hello' ? 'session' : { startedAt: 0 },
        }),
      },
      permissions: {
        getAll: async () => ({ permissions }),
        onAdded: { addListener: listener => events.addEventListener('added', listener) },
        onRemoved: { addListener: listener => events.addEventListener('removed', listener) },
      },
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
      idle: { queryState() {} },
    },
  });
  window.eval(bundle.text);
  const details = () => window.document.querySelector('#capabilities');
  const idle = () => [...details().querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === 'idle');
  platformReads[0].resolve({ os: 'win' });
  await setImmediate();
  details().open = true;

  permissions = ['idle'];
  events.dispatchEvent(new window.Event('added'));
  permissions = [];
  events.dispatchEvent(new window.Event('removed'));
  platformReads[2].resolve({ os: 'win' });
  await setImmediate();
  const latest = details();
  assert.equal(idle().cells[3].textContent, 'idle · 未授权');
  assert.equal(latest.open, true);

  platformReads[1].resolve({ os: 'win' });
  await setImmediate();
  assert.equal(idle().cells[1].textContent, '待授权');
  assert.equal(details(), latest);

  permissions = ['idle'];
  events.dispatchEvent(new window.Event('added'));
  permissions = [];
  events.dispatchEvent(new window.Event('removed'));
  platformReads[4].resolve({ os: 'win' });
  await setImmediate();
  const notice = window.document.querySelector('#notice');
  const latestNotice = notice.textContent;
  platformReads[3].reject(new window.Error('过期探测失败'));
  await setImmediate();
  assert.equal(notice.textContent, latestNotice);
});

test('无 WebOS、无组装缓存时独立构建与发布，签名覆盖整个 ZIP', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'kernel-standalone-'));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 }));
  for (const path of ['extension', 'scripts', 'tsconfig.kernel.json', 'tsconfig.json', 'package.json', 'LICENSE']) {
    await cp(resolve(path), join(cwd, path), { recursive: true });
  }
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const { version } = JSON.parse(await readFile(join(cwd, 'package.json')));
  const rsa = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = () => rsa().publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const { publicKey, privateKey } = rsa();
  const env = {
    ...process.env, WEBOS_WORKSPACE: join(cwd, 'missing'), GITHUB_SHA: 'a'.repeat(40),
    GITHUB_EVENT_NAME: 'release', GITHUB_EVENT_PATH: join(cwd, 'event.json'),
    CORE_APP_PUBLIC_KEY_B64: key(), CORE_APP_ROTATION_PUBLIC_KEY_B64: '',
    SYSTEM_PUBLIC_KEY_B64: key(), CORE_RUNTIME_PUBLIC_KEY_B64: key(), CHROME_EXTENSION_PUBLIC_KEY_B64: key(),
    BUILD_SIGNING_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
  };
  const event = { action: 'published', release: {
    draft: false, prerelease: false, id: 8, tag_name: 'v' + version, published_at: new Date(Date.now() - 5000).toISOString(),
  } };
  await writeFile(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  const build = (args, patch = {}) => execFileSync(process.execPath, ['scripts/build-kernel.mjs', ...args],
    { cwd, env: { ...env, ...patch }, stdio: 'pipe' });
  build([], { CORE_APP_PUBLIC_KEY_B64: '', SYSTEM_PUBLIC_KEY_B64: '' });
  const args = ['--release'];
  assert.throws(() => build(args, { CORE_APP_PUBLIC_KEY_B64: '' }), /CORE_APP_PUBLIC_KEY_B64/);
  assert.throws(() => build(args, { SYSTEM_PUBLIC_KEY_B64: env.CHROME_EXTENSION_PUBLIC_KEY_B64 }), /相互独立/);
  const pack = () => execFileSync(process.execPath,['scripts/package.mjs'],{ cwd,env,stdio:'pipe' });
  build(args);
  pack();
  const path = join(cwd, 'dist', 'WebKernel-v' + version + '.zip');
  const zip = await readFile(path);
  const signature = await readFile(path + '.sig');
  assert.ok(verify('RSA-SHA256', zip, publicKey, signature));
  assert.ok(!verify('RSA-SHA256', zip.subarray(1), publicKey, signature));
  const files = unzipSync(zip);
  const manifest = JSON.parse(Buffer.from(files['WebKernel/manifest.json']));
  assert.equal(manifest.key, env.CHROME_EXTENSION_PUBLIC_KEY_B64);
  assert.deepEqual(manifest.optional_host_permissions,['<all_urls>']);
  assert.equal(manifest.name, 'WebKernel');
  const js = Object.entries(files).filter(([p]) => p.endsWith('.js')).map(([, v]) => Buffer.from(v).toString()).join('');
  assert.ok(js.includes(env.CORE_APP_PUBLIC_KEY_B64));
  assert.ok(!js.includes(env.BUILD_SIGNING_PRIVATE_KEY_B64));
  assert.ok(!/location-check|xiaohongshu|doubao|xhs-adapter|workspace-settings|地点核验|小红书|豆包/i.test(js));
  build(args);
  pack();
  assert.deepEqual(await readFile(path), zip);
  event.release.draft = true;
  await writeFile(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  assert.throws(() => build(args), /stable GitHub Release/);
});
