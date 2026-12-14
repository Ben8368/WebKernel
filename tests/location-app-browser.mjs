import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const repo = 'https://github.com/Ben8368/WebOS/releases/download/';
const branch = 'https://raw.githubusercontent.com/Ben8368/WebOS/main/';
const catalogUrl = branch + 'registry/catalog.json';
const driversUrl = branch + 'registry/drivers.json';
const wasmPath = 'target/wasm32-unknown-unknown/release/webos.wasm';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const unpack = bytes => JSON.parse(Buffer.from(JSON.parse(bytes).body, 'base64'));

const searchPage = '<meta charset="utf-8">' + Array.from({ length: 5 }, (_, index) =>
  '<section class="note-item"><a class="cover" href="/explore/fixture-' + index + '"><img width="160" height="160" src="https://img.xhscdn.com/' +
  index + '.webp"></a></section>').join('');

const chatPage = `<meta charset="utf-8">
<div><textarea></textarea><input type="file" accept="image/*" multiple><button aria-label="发送">发送</button><div id="files"></div></div>
<p id="sent"></p><pre data-message-role="assistant"></pre>
<script>
  const file = document.querySelector('input');
  const editor = document.querySelector('textarea');
  const sent = document.querySelector('#sent');
  const reply = document.querySelector('pre');
  const previews = document.querySelector('#files');
  let token = location.pathname.split('/').at(-1).replace('fixture-', '');
  if (token) sent.textContent = token;
  function restore() { reply.textContent = localStorage.getItem('reply-' + token) || ''; }
  file.onchange = () => {
    previews.replaceChildren(...Array.from(file.files, () => {
      const remove = document.createElement('button');
      remove.setAttribute('aria-label', '删除附件');
      remove.textContent = '附件';
      return remove;
    }));
  };
  document.querySelector('[aria-label="发送"]').onclick = () => {
    token = editor.value.match(/LC[a-zA-Z0-9]{20}/)[0];
    const sends = JSON.parse(localStorage.getItem('sends') || '[]');
    sends.push({ token, attachments: file.files.length });
    localStorage.setItem('sends', JSON.stringify(sends));
    editor.value = '';
    file.value = '';
    previews.replaceChildren();
    sent.textContent = token;
    history.replaceState({}, '', '/chat/fixture-' + token);
    restore();
  };
  window.seedReply = task => {
    const images = Array.from({ length: 5 }, (_, i) => ({ index: i + 1, result: '匹配', confidence: '高', reason: '合成核验依据' }));
    localStorage.setItem('reply-' + task, JSON.stringify({ task, images }) + '\\nEND_' + task);
    restore();
  };
  restore();
</script>`;

test('Chromium 自动恢复被终止的 Worker，并在应用升级后保留原任务策略且不重发', { timeout: 180_000 }, async t => {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const core = resolve(process.env.CORE_WORKSPACE || '../WebOS');
  const webOs = core;
  const { buildAppDistribution, signAppDocument } = await import(pathToFileURL(join(webOs, 'scripts/build-app-distribution.mjs')));
  const { buildDriverDistribution } = await import(pathToFileURL(join(core, 'scripts/build-driver-distribution.mjs')));
  const root = await mkdtemp(join(tmpdir(), 'autooai-location-app-test-'));
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const { privateKey: driverPrivateKey, publicKey: driverPublicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const generated = join(root, 'distribution');
  const assets = new Map();
  let context;
  const server = createServer((request, response) => {
    const bytes = assets.get(new URL(request.url, 'http://127.0.0.1').searchParams.get('url'));
    response.writeHead(bytes ? 200 : 404).end(bytes);
  });
  t.after(async () => {
    await context?.close();
    await new Promise(resolveClose => server.close(resolveClose));
    assert.equal(dirname(root), resolve(tmpdir()));
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 });
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const loopback = 'http://127.0.0.1:' + server.address().port + '/?url=';
  const releasedAt = new Date(Date.now() - 60_000).toISOString();
  const driverOutput = join(root, 'drivers');
  const { driver: firstDriver, tag: driverTag } = await buildDriverDistribution({ key: driverPrivateKey, sequence: 1, output: driverOutput });
  const driverCatalog = await readFile(join(driverOutput, 'drivers.json'));
  const driverAsset = await readFile(join(driverOutput, driverTag, 'driver.json'));
  assets.set(driversUrl, driverCatalog);
  assets.set(repo + driverTag + '/driver.json', driverAsset);
  function signDriver(document) {
    const body = Buffer.from(JSON.stringify(document));
    return Buffer.from(JSON.stringify({
      keyId: 'core-driver-v1', body: body.toString('base64'), signature: sign('RSA-SHA256', body, driverPrivateKey).toString('base64'),
    }));
  }
  const updatedDriverDocument = { ...unpack(driverAsset), version: '1.1.0' };
  updatedDriverDocument.selectors = { ...updatedDriverDocument.selectors, card: 'section.signed-note-item' };
  const updatedDriverAsset = signDriver(updatedDriverDocument);
  const secondDriver = { id: firstDriver.id, version: updatedDriverDocument.version, sha256: hash(updatedDriverAsset) };
  assets.set(repo + 'driver-xhs-search-v1.1.0/driver.json', updatedDriverAsset);
  const packages = await buildAppDistribution({ key: privateKey, sequence: 1, output: generated });
  const [bundle] = packages.filter(item => item.entry.id === 'location-check');
  const adapterBundles = packages.filter(item => ['xhs-adapter', 'doubao-adapter'].includes(item.entry.id));
  const siteApplications = adapterBundles.map(({ entry: { id, version, manifestSha256 } }) => ({ id, version, manifestSha256 }))
    .sort((a, b) => ['xhs-adapter', 'doubao-adapter'].indexOf(a.id) - ['xhs-adapter', 'doubao-adapter'].indexOf(b.id));
  const nextSiteAdapters = [];
  for (const pkg of adapterBundles) {
    const manifestSource = await readFile(join(generated, pkg.tag, 'app-manifest.json'));
    const adapterSource = await readFile(join(generated, pkg.tag, 'site-adapter.json'));
    assets.set(repo + pkg.tag + '/app-manifest.json', manifestSource);
    assets.set(repo + pkg.tag + '/site-adapter.json', adapterSource);
    if (pkg.entry.id === 'xhs-adapter') {
      const definition = JSON.parse(adapterSource);
      definition.operations.readSearchCovers.card = 'section.signed-note-item';
      const nextSource = Buffer.from(JSON.stringify(definition));
      const nextManifest = signAppDocument({ ...unpack(manifestSource), version: '1.1.0',
        entry: { file: 'site-adapter.json', size: nextSource.length, sha256: hash(nextSource) } }, privateKey);
      const nextEntry = { ...pkg.entry, version: '1.1.0', manifestSha256: hash(nextManifest) };
      const nextTag = `app-${nextEntry.id}-v${nextEntry.version}`;
      assets.set(repo + nextTag + '/app-manifest.json', nextManifest);
      assets.set(repo + nextTag + '/site-adapter.json', nextSource);
      nextSiteAdapters.push(nextEntry);
    } else nextSiteAdapters.push(pkg.entry);
  }
  const nextSiteApplications = nextSiteAdapters.map(({ id, version, manifestSha256 }) => ({ id, version, manifestSha256 }))
    .sort((a, b) => ['xhs-adapter', 'doubao-adapter'].indexOf(a.id) - ['xhs-adapter', 'doubao-adapter'].indexOf(b.id));
  const initialCatalog = await readFile(join(generated, 'catalog.json'));
  const pathV1 = join(generated, bundle.tag);
  const initialManifest = await readFile(join(pathV1, 'app-manifest.json'));
  const initialSource = await readFile(join(pathV1, 'location-check.json'));
  const catalog = unpack(initialCatalog);
  assets.set(catalogUrl, initialCatalog);
  assets.set(repo + bundle.tag + '/app-manifest.json', initialManifest);
  assets.set(repo + bundle.tag + '/location-check.json', initialSource);
  const v2Definition = JSON.parse(initialSource);
  v2Definition.workflow.stableReplyReads = v2Definition.workflow.stableReplyReads === 4 ? 3 : 4;
  const v2Source = Buffer.from(JSON.stringify(v2Definition));
  const [major, minor] = bundle.entry.version.split('.').map(Number);
  const v2 = `${major}.${minor + 1}.0`;
  const v2Manifest = signAppDocument({
    ...unpack(initialManifest), version: v2,
    entry: { file: 'location-check.json', size: v2Source.length, sha256: hash(v2Source) },
  }, privateKey);
  const v2Entry = { ...bundle.entry, version: v2, manifestSha256: hash(v2Manifest) };
  const v2Path = repo + 'app-' + bundle.entry.id + '-v' + v2 + '/';
  assets.set(v2Path + 'app-manifest.json', v2Manifest);
  assets.set(v2Path + 'location-check.json', v2Source);

  // Real signed runtime and build lease, with no external network or production keys.
  const wasm = await readFile(join(core, wasmPath));
  const cargo = await readFile(join(core, 'Cargo.toml'), 'utf8');
  const coreVersion = cargo.match(/^version\s*=\s*"([\d.]+)"/m)[1];
  const corePath = repo + 'v' + coreVersion + '/';
  const wasmHash = hash(wasm);
  const wasmManifest = Buffer.from(JSON.stringify({
    schemaVersion: 1, abiVersion: 1, coreVersion, tagName: 'v' + coreVersion, minimumExtensionVersion: '0.1.0',
    publishedAt: releasedAt, wasm: { url: corePath + 'core.wasm', size: wasm.length, sha256: wasmHash },
  }));
  const { artifactName, version } = await json(new URL('../package.json', import.meta.url));
  const nextExtensionVersion = `${Number(version.split('.')[0]) + 1}.0.0`;
  assets.set(corePath + 'core.wasm', wasm);
  assets.set(corePath + 'runtime-manifest.json', wasmManifest);
  assets.set(corePath + 'runtime-manifest.sig', sign('RSA-SHA256', wasmManifest, privateKey).toString('base64'));
  assets.set(branch + 'runtime-config.json', JSON.stringify({
    schemaVersion: 2, enabled: true, minimumExtensionVersion: version, minimumCoreVersion: coreVersion,
    latestCoreVersion: coreVersion, releaseWindows: { [version]: releasedAt, [nextExtensionVersion]: releasedAt },
    releaseBuildIds: { [version]: 'github-release-42', [nextExtensionVersion]: 'github-release-43' }, revokedBuildIds: [],
  }));

  for (const name of ['extension', 'scripts', 'package.json', '.product', 'tsconfig.json']) {
    await cp(new URL('../' + name, import.meta.url), join(root, name), { recursive: true });
  }
  await symlink(resolve('node_modules'), join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const event = join(root, 'release.json');
  await writeFile(event, JSON.stringify({
    action: 'published', release: { id: 42, draft: false, prerelease: false, tag_name: 'v' + version, published_at: releasedAt },
  }));
  const manifestPath = join(root, 'extension', 'manifest.json');
  const manifest = await json(manifestPath);
  manifest.host_permissions.push('http://127.0.0.1/*', ...manifest.optional_host_permissions);
  manifest.optional_host_permissions = [];
  await writeFile(manifestPath, JSON.stringify(manifest));
  const backgroundPath = join(root, 'extension', 'background-entry.ts');
  const workspaceEntry = join(root, '.product', 'shell', 'app', 'main.tsx');
  await writeFile(workspaceEntry, await readFile(workspaceEntry, 'utf8') + `
import { invoke } from '@kernel/ipc';
Object.assign(window, { invoke });
import { installApp, installedApps, prepareApp, refreshCatalog } from '@kernel/packages';
Object.assign(window, {
  async installLocationFixture() {
    const catalog = await refreshCatalog();
    const state = await installedApps();
    for (const id of ['xhs-adapter', 'doubao-adapter']) {
      const entry = catalog.apps.find(item => item.id === id);
      if (state.apps.some(app => app.entry.id === id && app.entry.version === entry.version && app.enabled)) continue;
      const adapter = await prepareApp(entry);
      await installApp(adapter, []);
    }
    const entry = catalog.apps.find(item => item.id === 'location-check');
    const candidate = await prepareApp(entry);
    await installApp(candidate, ['location.check']);
  },
});
`);
  await writeFile(backgroundPath, `
import { taskServices } from '@os/apps/location-check/src/executor';
import { bootId } from '@kernel/power';
globalThis.fixtureBoot = bootId;
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('https://img.xhscdn.com/')) return fetchOriginal(chrome.runtime.getURL('static/wallpaper.webp'), options);
  if (!/^https:\\/\\/(raw.githubusercontent.com|github.com)\\//.test(String(url))) return fetchOriginal(url, options);
  const response = await fetchOriginal(${JSON.stringify(loopback)} + encodeURIComponent(url), options);
  Object.defineProperty(response, 'url', { value: url });
  return response;
};
// Creating a blank tab first lets the Chromium fixture attach interception before the initial navigation.
const createTab = chrome.tabs.create.bind(chrome.tabs);
chrome.tabs.create = async options => {
  if (!options.url?.startsWith('https://www.')) return createTab(options);
  const tab = await createTab({ ...options, url: 'about:blank' });
  await new Promise(resolve => setTimeout(resolve, 500));
  return chrome.tabs.update(tab.id, { url: options.url });
};
// Observe real reply reads, without changing the site driver or Wasm result.
const readChat = taskServices.readChat;
taskServices.readChat = async (...args) => {
  const response = await readChat(...args);
  if (response.text?.includes('合成核验依据')) {
    const token = args[3];
    const count = (await chrome.storage.session.get(token))[token] || 0;
    await chrome.storage.session.set({ [token]: count + 1, ['boot-' + token]: bootId });
    return response;
  }
  return { ...response, text: '回复尚未生成' };
};
` + await readFile(backgroundPath, 'utf8'));
  execFileSync(process.execPath, ['scripts/build.mjs', '--release'], {
    cwd: root,
    env: {
      ...process.env, GITHUB_EVENT_NAME: 'release', GITHUB_EVENT_PATH: event,
      GITHUB_SHA: '1'.repeat(40), WEBOS_SHA: '2'.repeat(40),
      BUILD_SIGNING_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
      CORE_RUNTIME_PUBLIC_KEY_B64: key, CHROME_EXTENSION_PUBLIC_KEY_B64: key, CORE_APP_PUBLIC_KEY_B64: key,
      CORE_DRIVER_PUBLIC_KEY_B64: driverPublicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    },
  });
  const extension = join(root, 'dist', artifactName);
  const photo = await readFile(join(extension, 'static/wallpaper.webp'));
  const browserErrors = [];
  async function launch() {
    context = await chromium.launchPersistentContext(join(root, 'profile'), {
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
    });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('chrome-extension:') || url.startsWith(loopback)) return route.continue();
      if (assets.has(url)) return route.fulfill({ body: assets.get(url), contentType: 'text/plain; charset=utf-8' });
      if (url.startsWith('https://img.xhscdn.com/')) return route.fulfill({ body: photo, contentType: 'image/webp' });
      if (url.startsWith('https://www.xiaohongshu.com/search_result')) {
        const place = new URL(url).searchParams.get('keyword');
        const body = place === '合成地点乙' ? searchPage.replaceAll('class="note-item"', 'class="signed-note-item"') : searchPage;
        return route.fulfill({ body, contentType: 'text/html; charset=utf-8' });
      }
      if (url.startsWith('https://www.doubao.com/chat')) return route.fulfill({ body: chatPage, contentType: 'text/html; charset=utf-8' });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    worker.on('console', message => { if (message.type() === 'warning' || message.type() === 'error') browserErrors.push(message.text()); });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(new URL('workspace.html', worker.url()).href);
    return page;
  }

  let page = await launch();
  const requirePairedWebOsUi = process.env.WEBOS_PAIRED_UI === 'true';
  const coreVersionLabel = page.locator('.rp-core-version');
  if (requirePairedWebOsUi) await coreVersionLabel.waitFor();
  if (await coreVersionLabel.count()) assert.equal(await coreVersionLabel.textContent(), `v${coreVersion}`);
  const upgrade = page.getByRole('link', { name: `下载 WebOS v${nextExtensionVersion}` });
  if (requirePairedWebOsUi) await upgrade.waitFor();
  if (await upgrade.count()) {
    assert.equal(await upgrade.getAttribute('href'), `https://github.com/Ben8368/WebKernel/releases/tag/v${nextExtensionVersion}`);
  }

  async function send(command) {
    const response = await page.evaluate(command => window.invoke(`location-check.${command.type}`, command), command);
    assert.ok(response?.queue, response?.error);
    return response.queue;
  }
  const readQueue = () => send({ type: 'read' });
  async function assertLocationInstalled() {
    await page.locator('#desktop-location-check').waitFor();
    await page.locator('#desktop-app-center').click();
    await page.getByRole('button', { name: '已安装', exact: true }).click();
    await page.locator('.signed-app-card').filter({ hasText: 'AutoOAI' }).getByRole('button', { name: '打开' }).waitFor();
  }
  async function waitJob(place, matches) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const { jobs } = await readQueue();
      const job = jobs.find(item => item.place === place);
      if (job?.status === 'failed' || job?.status === 'review') assert.fail(JSON.stringify(job));
      if (job && matches(job)) return job;
      await delay(250);
    }
    assert.fail(JSON.stringify(await readQueue()));
  }
  async function start(place) {
    await send({ type: 'add', places: [place] });
    await send({ type: 'start', consent: true });
    return waitJob(place, job => job.phase === 'reply' && job.aiUrl.includes('/fixture-'));
  }
  async function sentFrom(job) {
    const tab = context.pages().find(tab => tab.url() === job.aiUrl);
    assert.ok(tab, 'original conversation is visible in Chromium');
    return tab;
  }
  async function readCount(job) {
    return page.evaluate(async token => (await chrome.storage.session.get(token))[token], job.token);
  }
  const oldPlace = '合成地点甲';
  const newPlace = '合成地点乙';
  try {
    await page.waitForFunction(() => typeof window.installLocationFixture === 'function');
    await page.evaluate(() => window.installLocationFixture());
    await assertLocationInstalled();
    const interrupted = await start('合成地点中断');
    const chat = await sentFrom(interrupted);
    const workspace = page.url();
    const worker = context.serviceWorkers()[0];
    const before = await worker.evaluate(() => globalThis.fixtureBoot);
    assert.ok(before);
    const observer = await context.newPage();
    await observer.goto(new URL('manifest.json', workspace).href);
    await page.close();
    const cdp = await context.newCDPSession(observer);
    let version;
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      version = versions.find(v => v.scriptURL === worker.url()) ?? version;
    });
    await cdp.send('ServiceWorker.enable');
    for (let i = 0; i < 50 && !version; i++) await delay(100);
    assert.equal(version?.runningStatus, 'running');
    await cdp.send('ServiceWorker.stopWorker', { versionId: version.versionId });
    for (let i = 0; i < 50 && version.runningStatus !== 'stopped'; i++) await delay(100);
    assert.equal(version.runningStatus, 'stopped');
    await cdp.detach();
    await chat.evaluate(token => window.seedReply(token), interrupted.token);
    // 仅读取扩展会话存储，不向后台发送 IPC。Playwright 可能复用同一个 Worker 句柄。
    const reads = JSON.parse(initialSource).workflow.stableReplyReads;
    let after;
    for (let i = 0; i < 150; i++) {
      const snapshot = await observer.evaluate(token => chrome.storage.session.get([token, 'boot-' + token]), interrupted.token);
      if (snapshot[interrupted.token] >= reads) {
        after = snapshot['boot-' + interrupted.token];
        break;
      }
      await delay(500);
    }
    assert.ok(after && after !== before);
    await observer.close();
    page = await context.newPage();
    await page.goto(workspace);
    await page.waitForFunction(() => typeof window.invoke === 'function');
    const resumed = await waitJob(interrupted.place, job => job.status === 'done');
    assert.equal(resumed.token, interrupted.token);
    assert.equal(resumed.aiUrl, interrupted.aiUrl);
    assert.equal(resumed.results.length, 5);
    await chat.close();
    await page.evaluate(() => {
      window.taskEvents = 0;
      const port = chrome.runtime.connect({ name: 'workspace:location-check' });
      port.onMessage.addListener(message => { if (message.type === 'changed') window.taskEvents++; });
    });
    const old = await start(oldPlace);
    await page.waitForFunction(() => window.taskEvents > 0);
    assert.deepEqual(old.application, { id: bundle.entry.id, version: bundle.entry.version, manifestSha256: bundle.entry.manifestSha256 });
    assert.deepEqual(old.core, { coreVersion, wasmHash });
    assert.deepEqual(old.siteApplications, siteApplications);
    const oldTab = await sentFrom(old);
    await send({ type: 'pause' });
    await waitJob(oldPlace, job => job.status === 'uncertain');
    await oldTab.evaluate(token => window.seedReply(token), old.token);
    await oldTab.close();
    await page.close();

    page = await context.newPage();
    await page.goto(new URL('workspace.html', context.serviceWorkers()[0].url()).href);
    const originalBuild = await page.evaluate(async () => ({
      id: chrome.runtime.id, version: chrome.runtime.getManifest().version,
      release: await (await fetch(chrome.runtime.getURL('build-meta.json'))).json(),
    }));
    assets.set(catalogUrl, signAppDocument({
      ...catalog, sequence: 2, apps: catalog.apps.map(entry =>
        entry.id === v2Entry.id ? v2Entry : nextSiteAdapters.find(adapter => adapter.id === entry.id) ?? entry),
    }, privateKey));
    assets.delete(repo + bundle.tag + '/app-manifest.json');
    assets.delete(repo + bundle.tag + '/location-check.json');
    assets.set(driversUrl, signDriver({ ...unpack(driverCatalog), sequence: 2, driver: secondDriver, revokedDigests: [firstDriver.sha256] }));
    assets.delete(repo + driverTag + '/driver.json');
    await page.waitForFunction(() => typeof window.installLocationFixture === 'function');
    await page.evaluate(() => window.installLocationFixture());
    await context.close();
    page = await launch();
    assert.deepEqual(await page.evaluate(async () => ({
      id: chrome.runtime.id, version: chrome.runtime.getManifest().version,
      release: await (await fetch(chrome.runtime.getURL('build-meta.json'))).json(),
    })), originalBuild);

    await assertLocationInstalled();
    await send({ type: 'recover', id: old.id });
    const recovered = await waitJob(oldPlace, job => job.status === 'done');
    assert.deepEqual(recovered.application, old.application);
    assert.deepEqual(recovered.core, old.core);
    assert.deepEqual(recovered.siteApplications, siteApplications);
    assert.equal(recovered.token, old.token);
    assert.equal(recovered.aiUrl, old.aiUrl);
    assert.equal(recovered.results.length, 5);
    assert.equal(await readCount(recovered), JSON.parse(initialSource).workflow.stableReplyReads);

    const fresh = await start(newPlace);
    assert.deepEqual(fresh.application, { id: v2Entry.id, version: v2, manifestSha256: v2Entry.manifestSha256 });
    assert.deepEqual(fresh.core, old.core);
    assert.deepEqual(fresh.siteApplications, nextSiteApplications);
    const newTab = await sentFrom(fresh);
    const closed = newTab.waitForEvent('close', { timeout: 10_000 });
    const sends = await newTab.evaluate(token => {
      window.seedReply(token);
      return JSON.parse(localStorage.getItem('sends'));
    }, fresh.token);
    const done = await waitJob(newPlace, job => job.status === 'done');
    assert.equal(done.results.length, 5);
    assert.equal(await readCount(done), v2Definition.workflow.stableReplyReads);
    await closed;
    assert.deepEqual(sends, [
      { token: interrupted.token, attachments: 5 },
      { token: old.token, attachments: 5 }, { token: fresh.token, attachments: 5 },
    ]);
  } catch (error) {
    t.diagnostic(JSON.stringify(browserErrors));
    t.diagnostic(await page.locator('body').innerText({ timeout: 1000 }).catch(() => '工作台不可读'));
    throw error;
  }
});
