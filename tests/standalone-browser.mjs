import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

test('独立宿主加载签名工作台，拒绝篡改和撤销，离线保留本地导出', { timeout: 60000 }, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { buildAppDistribution, signAppDocument } = await import(pathToFileURL(
    resolve(process.env.CORE_WORKSPACE || '../WebOS', 'scripts/build-app-distribution.mjs')));
  const dir = await mkdtemp(join(tmpdir(), 'independent-host-'));
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const packages = await buildAppDistribution({ key: privateKey, sequence: 1, output: dir });
  const signed = await readFile(join(dir, 'catalog.json'));
  const catalog = JSON.parse(Buffer.from(JSON.parse(signed).body, 'base64'));
  // 对端升级前，用原有签名样例验证工作台。
  const modern = !!catalog.workspace;
  const bundle = packages.find(item => item.entry.id === (modern ? 'place-list' : 'sandbox-sample'));
  const { id, title, version, manifestSha256 } = bundle.entry;
  if (!modern) catalog.workspace = { kernelApi: 1, osApi: 1, title: 'WebOS', apps: [id] };
  let index = modern ? signed : signAppDocument(catalog, privateKey);
  const urls = new Map();
  for (const file of ['app-manifest.json', 'app.js']) {
    urls.set('https://github.com/Ben8368/WebOS/releases/download/' + bundle.tag + '/' + file, await readFile(join(dir, bundle.tag, file)));
  }
  for (const path of ['extension', 'scripts', 'tsconfig.kernel.json', 'tsconfig.json', 'package.json']) {
    await cp(resolve(path), join(dir, path), { recursive: true });
  }
  await symlink(resolve('node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  execFileSync(process.execPath, ['scripts/build-kernel.mjs'], {
    cwd: dir, timeout: 15000,
    env: { ...process.env, CORE_APP_PUBLIC_KEY_B64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') },
  });
  const extension = join(dir, 'dist/WebKernel');
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('chrome-extension:')) return route.continue();
    const body = url === 'https://raw.githubusercontent.com/Ben8368/WebOS/main/registry/catalog.json' ? index : urls.get(url);
    return body ? route.fulfill({ body }) : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(new URL('workspace.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByText(/内核已就绪/).waitFor();
  const card = page.getByRole('article').filter({ hasText: title });
  const install = card.getByRole('button', { name: '安装 ' + version });
  const sourceUrl = [...urls.keys()].find(url => url.endsWith('/app.js'));
  const source = urls.get(sourceUrl);
  urls.set(sourceUrl, Buffer.alloc(source.length, 32));
  await install.click();
  await page.getByText(/SHA-256 校验失败/).waitFor();
  urls.set(sourceUrl, source);
  await install.click();
  await button('确认安装').click();
  if (modern) await card.getByRole('textbox').fill('北京\n上海\n 北京 \n' + '长'.repeat(301));
  await card.getByRole('button', { name: '运行', exact: true }).click();
  await card.getByText(modern ? /可用地点 2 个/ : /安全能力概览/).waitFor();
  index = undefined;
  await button('刷新签名目录').click();
  await page.getByText(/可导出本地数据/).waitFor();
  await button('运行').waitFor({ state: 'hidden' });
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出本地数据').click()]);
  const records = JSON.parse(await readFile(await download.path()));
  assert.equal(records[0].id, id);
  assert.ok(!('source' in records[0]) && !('input' in records[0]));
  index = signAppDocument({ ...catalog, sequence: 2, workspace: { ...catalog.workspace, apps: [] },
    apps: [], revokedManifestDigests: [manifestSha256] }, privateKey);
  await button('刷新签名目录').click();
  await card.getByText(/已撤销/).waitFor();
  assert.equal(await button('运行').count(), 0);
  await button('卸载').click();
  await card.waitFor({ state: 'hidden' });
});
