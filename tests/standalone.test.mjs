import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { unzipSync } from 'fflate';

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
    KERNEL_EXTENSION_PUBLIC_KEY_B64: key(), CHROME_EXTENSION_PUBLIC_KEY_B64: key(),
    BUILD_SIGNING_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
  };
  const event = { action: 'published', release: {
    draft: false, prerelease: false, id: 8, tag_name: 'kernel-v' + version, published_at: new Date(Date.now() - 5000).toISOString(),
  } };
  await writeFile(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  const build = (args, patch = {}) => execFileSync(process.execPath, ['scripts/build-kernel.mjs', ...args],
    { cwd, env: { ...env, ...patch }, stdio: 'pipe' });
  build([], { CORE_APP_PUBLIC_KEY_B64: '', KERNEL_EXTENSION_PUBLIC_KEY_B64: '' });
  const args = ['--release'];
  assert.throws(() => build(args, { CORE_APP_PUBLIC_KEY_B64: '' }), /CORE_APP_PUBLIC_KEY_B64/);
  assert.throws(() => build(args, { KERNEL_EXTENSION_PUBLIC_KEY_B64: env.CHROME_EXTENSION_PUBLIC_KEY_B64 }), /扩展 ID/);
  build(args);
  const path = join(cwd, 'dist', 'WebKernel-v' + version + '.zip');
  const zip = await readFile(path);
  const signature = await readFile(path + '.sig');
  assert.ok(verify('RSA-SHA256', zip, publicKey, signature));
  assert.ok(!verify('RSA-SHA256', zip.subarray(1), publicKey, signature));
  const files = unzipSync(zip);
  const manifest = JSON.parse(Buffer.from(files['WebKernel/manifest.json']));
  assert.equal(manifest.key, env.KERNEL_EXTENSION_PUBLIC_KEY_B64);
  assert.ok(!manifest.permissions.includes('scripting') && !manifest.optional_host_permissions);
  assert.equal(manifest.name, 'WebKernel');
  const js = Object.entries(files).filter(([p]) => p.endsWith('.js')).map(([, v]) => Buffer.from(v).toString()).join('');
  assert.ok(js.includes(env.CORE_APP_PUBLIC_KEY_B64));
  assert.ok(!js.includes(env.BUILD_SIGNING_PRIVATE_KEY_B64));
  assert.ok(!/autoOai|location-check|xiaohongshu|doubao|xhs-adapter|workspace-settings|地点核验|小红书|豆包/i.test(js));
  build(args);
  assert.deepEqual(await readFile(path), zip);
  event.release.draft = true;
  await writeFile(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  assert.throws(() => build(args), /事件无效/);
});
