import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

test('工作流宿主从签名目录安装应用，关闭窗口后保留本地队列', { timeout: 45000 }, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { buildAppDistribution } = await import(pathToFileURL(
    resolve(process.env.CORE_WORKSPACE || '../WebOS', 'scripts/build-app-distribution.mjs')));
  const dir = await mkdtemp(join(tmpdir(), 'workflow-host-'));
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const packages = await buildAppDistribution({ key: privateKey, sequence: 1, output: dir });
  const urls = new Map([['https://raw.githubusercontent.com/Ben8368/WebOS/main/registry/catalog.json',
    await readFile(join(dir, 'catalog.json'))]]);
  for (const { tag, entry } of packages) {
    if (!['site-adapter', 'workflow'].includes(entry.requirements?.runtime)) continue;
    const manifest = await readFile(join(dir, tag, 'app-manifest.json'));
    const file = JSON.parse(Buffer.from(JSON.parse(manifest).body, 'base64')).entry.file;
    const url = 'https://github.com/Ben8368/WebOS/releases/download/' + tag + '/';
    urls.set(url + 'app-manifest.json', manifest);
    urls.set(url + file, await readFile(join(dir, tag, file)));
  }
  for (const path of ['extension', 'scripts', 'tsconfig.json', 'package.json', '.product']) {
    await cp(resolve(path), join(dir, path), { recursive: true });
  }
  await symlink(resolve('node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  execFileSync(process.execPath, ['scripts/build.mjs', '--workflows'], { cwd: dir, env: {
    ...process.env, CORE_APP_PUBLIC_KEY_B64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  } });
  const extension = join(dir, 'dist/WebKernelWorkflows');
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json')));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(!manifest.optional_host_permissions.includes('<all_urls>'));
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('chrome-extension:')) return route.continue();
    return urls.has(url) ? route.fulfill({ body: urls.get(url) }) : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(new URL('workspace.html', worker.url()).href);
  for (const id of ['xhs-adapter', 'doubao-adapter', 'location-check']) {
    const card = page.locator('#app-' + id);
    await card.getByRole('button', { name: /^安装 / }).click();
    await page.getByRole('button', { name: '确认安装' }).click();
    await card.getByText(/已启用/).waitFor();
    assert.equal(await card.getByRole('button', { name: '运行' }).count(), 0);
  }
  const open = page.locator('#app-location-check').getByRole('button', { name: '打开' });
  await open.click();
  const view = page.locator('.workflow');
  await view.getByText('暂无任务。').waitFor();
  await view.locator('textarea').fill('本地测试地点');
  await view.getByText('加入队列').click();
  await view.getByText(/本地测试地点 · 待处理/).waitFor();
  await view.getByText('关闭窗口').click();
  await open.click();
  await view.getByText(/本地测试地点 · 待处理/).waitFor();
  await page.locator('#app-location-check').getByText('停用', { exact: true }).click();
  await view.waitFor({ state: 'detached' });
});
