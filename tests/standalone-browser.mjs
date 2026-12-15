import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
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
  const places = packages.find(item => item.entry.id === 'place-list');
  const readPackage = async item => JSON.parse(Buffer.from(JSON.parse(
    await readFile(join(dir, item.tag, 'app-manifest.json'))).body, 'base64'));
  const modern = !!places && (await readPackage(places)).minimumHostVersion !== '0.2.4';
  const bundle = packages.find(item => item.entry.id === (modern ? 'place-list' : 'sandbox-sample'));
  const { id, title, version, manifestSha256 } = bundle.entry;
  if (!catalog.workspace) catalog.workspace = { kernelApi: 1, osApi: 1, title: 'WebOS', apps: [id] };
  const urls = new Map();
  const manifest = await readPackage(bundle);
  if (places && !modern) {
    urls.set('https://github.com/Ben8368/WebOS/releases/download/' + places.tag + '/app-manifest.json',
      await readFile(join(dir, places.tag, 'app-manifest.json')));
  }
  const legacy = [['legacy-text', 'input.text'], ['legacy-display', 'system.displays']];
  const fileId = 'file-test';
  const fileSource = Buffer.from(`
    let id = 0, next;
    function call(method, input = {}) {
      return new Promise(resolve => {
        next = resolve;
        postMessage({ type: 'request', requestId: ++id, version: 1, method, input });
      });
    }
    onmessage = async ({data}) => {
      if (data.type === 'response') return next(data.value);
      try {
        const rows = [];
        for (const path of ['db/1', 'opfs/2']) {
          const {handle} = await call('vfs.open', {text: path});
          const {text} = await call('vfs.read', {handle});
          rows.push(path + ' ' + (text || '空'));
          if (!(await call('vfs.write', {handle, text: '已保存'})).ok) throw Error();
          if (!(await call('vfs.close', {handle})).ok) throw Error();
        }
        postMessage({type: 'result', title: '文件检查', rows});
      } catch { postMessage({type: 'error', message: '文件检查失败'}); }
    };`);
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const fileManifest = signAppDocument({ ...manifest, id: fileId, minimumHostVersion: '0.2.5', hostApiVersion: 3,
    runtime: 'javascript', capabilities: ['vfs.app'], entry: {file: 'app.js', size: fileSource.length, sha256: sha(fileSource)} }, privateKey);
  const fileBase = 'https://github.com/Ben8368/WebOS/releases/download/app-' + fileId + '-v' + version;
  catalog.apps.push({id: fileId, title: '文件验证', version, description: '', manifestSha256: sha(fileManifest)});
  catalog.workspace.apps.push(fileId);
  urls.set(fileBase + '/app-manifest.json', fileManifest);
  urls.set(fileBase + '/app.js', fileSource);
  for (const [name, capability] of legacy) {
    const bytes = signAppDocument({ ...manifest, id: name, hostApiVersion: 3, runtime: 'javascript',
      minimumHostVersion: '0.2.4', capabilities: [capability] }, privateKey);
    catalog.apps.push({ id: name, title: name, description: '', version,
      manifestSha256: createHash('sha256').update(bytes).digest('hex') });
    catalog.workspace.apps.push(name);
    urls.set('https://github.com/Ben8368/WebOS/releases/download/app-' + name + '-v' + version + '/app-manifest.json', bytes);
  }
  let index = signAppDocument(catalog, privateKey);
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
  let catalogReads = 0;
  let failAt = -1;
  let hold;
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith('chrome-extension:')) return route.continue();
    const isCatalog = url === 'https://raw.githubusercontent.com/Ben8368/WebOS/main/registry/catalog.json';
    if (isCatalog && ++catalogReads === failAt) return route.abort();
    if (isCatalog && hold && (!hold.at || hold.at === catalogReads)) {
      hold.started.resolve();
      await hold.resume.promise;
    }
    const body = isCatalog ? index : urls.get(url);
    return body ? route.fulfill({ body }) : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(new URL('workspace.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByText(/内核已就绪/).waitFor();
  await page.locator('summary').filter({ hasText: 'Chrome 120+' }).click();
  await page.getByRole('row').filter({ hasText: 'system.cpu' }).filter({ hasText: '已授权' }).waitFor();
  await page.getByRole('row').filter({ hasText: 'system.display' }).filter({ hasText: '未声明' }).waitFor();
  await page.locator('summary').filter({ hasText: 'Chrome 120+' }).click();
  for (const [name, capability] of legacy) {
    await page.getByRole('article').filter({ hasText: name }).getByRole('button', { name: '安装 ' + version }).click();
    await page.locator('#notice').filter({ hasText: capability }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
  }
  if (places && !modern) {
    await page.getByRole('article').filter({ hasText: places.entry.title }).getByRole('button', { name: '安装 ' + places.entry.version }).click();
    await page.locator('#notice').filter({ hasText: 'input.text' }).waitFor();
  }
  const card = page.getByRole('article').filter({ hasText: title });
  const install = card.getByRole('button', { name: '安装 ' + version });
  const sourceUrl = [...urls.keys()].find(url => url.endsWith(bundle.tag + '/app.js'));
  const source = urls.get(sourceUrl);
  urls.set(sourceUrl, Buffer.alloc(source.length, 32));
  await install.click();
  await page.getByText(/SHA-256 校验失败/).waitFor();
  urls.set(sourceUrl, source);
  await install.click();
  await button('确认安装').click();
  if (bundle.entry.view) {
    assert.equal(await card.getByRole('textbox').getAttribute('placeholder'), bundle.entry.view.placeholder);
    assert.equal(await card.getByRole('textbox').getAttribute('rows'), String(bundle.entry.view.rows));
  }
  if (bundle.entry.controls) {
    await card.getByLabel('去掉行首尾空白').check();
    await card.getByLabel('分组内去重').check();
    await card.getByRole('textbox').fill('广州\n 广州 ');
    await card.getByRole('button', { name: '运行', exact: true }).click();
    await card.getByText(/非空地点 1 个/).waitFor();
    assert.equal(await card.getByRole('textbox').inputValue(), '广州\n 广州 ');
    await card.getByLabel('分组内去重').uncheck();
    await card.getByLabel('去掉行首尾空白').uncheck();
  }
  if (modern) await card.getByRole('textbox').fill('北京\n上海\n 北京 \n' + '长'.repeat(301));
  await card.getByRole('button', { name: '运行', exact: true }).click();
  await card.getByText(modern ? /可用地点 2 个/ : /安全能力概览/).waitFor();
  if (modern) {
    const text = '南昌\n南昌\n\n深圳\n成都';
    await card.getByRole('textbox').fill(text);
    hold = { started: Promise.withResolvers(), resume: Promise.withResolvers() };
    const startCount = catalogReads;
    try {
      await button('分组运行').click();
      await hold.started.promise;
      await button('本组后暂停').click();
    } finally {
      hold.resume.resolve();
      hold = undefined;
    }
    await card.getByText('分组进度 · 1/2').waitFor();
    assert.equal(catalogReads, startCount + 1);
    const cdp = await context.newCDPSession(page);
    let status;
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      status = versions.find(item => item.scriptURL === worker.url()) ?? status;
    });
    await cdp.send('ServiceWorker.enable');
    for (let n = 0; n < 50 && !status; n++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(status?.runningStatus, 'running');
    await cdp.send('ServiceWorker.stopWorker', { versionId: status.versionId });
    for (let n = 0; n < 50 && status.runningStatus !== 'stopped'; n++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(status.runningStatus, 'stopped');
    await cdp.detach();
    await button('继续处理').click();
    await card.getByText('分组进度 · 2/2').waitFor().catch(async error => {
      throw new Error(await page.locator('#notice').innerText(), {cause: error});
    });
    assert.equal(catalogReads, startCount + 2);
    await button('清除分组记录').click();
    await card.getByText(/分组进度/).waitFor({ state: 'hidden' });
    const observer = await context.newPage();
    await observer.goto(new URL('workspace.html', worker.url()).href);
    await observer.getByRole('button', { name: '分组运行', exact: true }).waitFor();
    await observer.getByRole('textbox').fill(text);
    hold = { started: Promise.withResolvers(), resume: Promise.withResolvers(), at: catalogReads + 2 };
    try {
      await observer.getByRole('button', { name: '后台处理' }).click();
      await card.getByText('分组进度 · 1/2').waitFor();
      await hold.started.promise;
      await observer.close();
    } finally {
      hold.resume.resolve();
      hold = undefined;
    }
    await card.getByText('分组进度 · 2/2').waitFor();
    await button('清除分组记录').click();
    await card.getByText(/分组进度/).waitFor({ state: 'hidden' });
    failAt = catalogReads + 2;
    await button('分组运行').click();
    await page.getByText(/签名应用目录暂不可用/).waitFor();
    await card.getByText('分组进度 · 1/2').waitFor();
    await page.reload();
    await button('继续分组运行').waitFor();
    assert.equal(await card.getByRole('textbox').inputValue(), '');
    await card.getByRole('textbox').fill('其他\n\n深圳');
    await button('继续分组运行').click();
    await page.getByText(/请核对原始分组文本/).waitFor();
    await card.getByRole('textbox').fill(text);
    const before = catalogReads;
    await button('继续分组运行').click();
    await card.getByText('分组进度 · 2/2').waitFor();
    assert.equal(catalogReads - before, 1);
    assert.match(await card.locator('output').innerText(), /第 1 组[\s\S]*重复 1 个[\s\S]*第 2 组[\s\S]*可用地点 2 个/);
  }
  const files = page.getByRole('article').filter({ hasText: '文件验证' });
  await files.getByRole('button', { name: '安装 ' + version }).click();
  await button('确认安装').click();
  await files.getByRole('button', { name: '运行', exact: true }).click();
  await files.getByText(/db\/1 空[\s\S]*opfs\/2 空/).waitFor();
  await page.reload();
  await files.getByRole('button', { name: '运行', exact: true }).click();
  await files.getByText(/db\/1 已保存[\s\S]*opfs\/2 已保存/).waitFor();
  await files.getByText('应用文件').click();
  await files.getByLabel('持久文件位置').selectOption('opfs/2');
  await files.locator('input[type=file]').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('授权文本') });
  page.once('dialog', dialog => dialog.accept());
  await button('导入文件').click();
  await page.getByText('已导入 opfs/2').waitFor();
  const [note] = await Promise.all([page.waitForEvent('download'), button('下载文本').click()]);
  assert.equal(await readFile(await note.path(), 'utf8'), '授权文本');
  page.once('dialog', dialog => dialog.accept());
  await button('删除文件').click();
  await page.getByText('已删除 opfs/2').waitFor();
  await button('下载文本').click();
  await page.getByText('此位置没有文件。').waitFor();
  const quota = await context.newCDPSession(page);
  const origin = await page.evaluate(() => location.origin);
  try {
    await quota.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
    const error = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      try {
        const file = await root.getFileHandle('quota-test', { create: true });
        const writer = await file.createWritable();
        await writer.write(new Uint8Array(65536));
        await writer.close();
      } catch (error) { return error.name; }
    });
    assert.equal(error, 'QuotaExceededError');
  } finally {
    await quota.send('Storage.overrideQuotaForOrigin', { origin });
    await quota.detach();
  }
  await files.getByRole('button', { name: '卸载' }).click();
  await files.getByRole('button', { name: '安装 ' + version }).waitFor();
  index = undefined;
  await button('刷新签名目录').click();
  await page.getByText(/可导出本地数据/).waitFor();
  await button('运行').waitFor({ state: 'hidden' });
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出本地数据').click()]);
  const records = JSON.parse(await readFile(await download.path()));
  assert.equal(records[0].id, id);
  assert.ok(!('source' in records[0]) && !('input' in records[0]));
  if (modern) {
    assert.equal(records[0].batch.results.length, 2);
    assert.doesNotMatch(JSON.stringify(records), /inputSha256|南昌|深圳/);
    await button('清除分组记录').click();
    await card.getByText(/分组进度/).waitFor({ state: 'hidden' });
  }
  await page.getByText('历史记录', {exact:true}).click();
  const archive = { name: 'history.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([
    { id, version, grants: ['untrusted'], enabled: true, result: '只读测试' },
    { id, version, result: '冲突内容' }
  ])) };
  await page.locator('#archive').setInputFiles(archive);
  await page.locator('#preview').filter({hasText: '新增 1，重复 0，冲突 1'}).waitFor();
  assert.equal(await page.locator('#history').textContent(), '');
  await button('确认导入').click();
  await page.locator('#history').filter({hasText: '只读测试'}).waitFor();
  await page.locator('#archive').setInputFiles(archive);
  await page.locator('#preview').filter({hasText: '新增 0，重复 1，冲突 1'}).waitFor();
  assert.ok(await button('确认导入').isDisabled());
  page.once('dialog', dialog => dialog.accept());
  await button('撤销上次导入').click();
  await page.getByText('已撤销上次导入。').waitFor();
  assert.equal(await page.locator('#history').textContent(), '');
  index = signAppDocument({ ...catalog, sequence: 2, workspace: { ...catalog.workspace, apps: [] },
    apps: [], revokedManifestDigests: [manifestSha256] }, privateKey);
  await button('刷新签名目录').click();
  await card.getByText(/已撤销/).waitFor();
  assert.equal(await button('运行').count(), 0);
  await button('卸载').click();
  await card.waitFor({ state: 'hidden' });
});
