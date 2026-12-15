import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const extensionVersion = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
const repo = 'https://github.com/Ben8368/WebOS/releases/download/';
const indexUrl = 'https://raw.githubusercontent.com/Ben8368/WebOS/main/registry/catalog.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('Chromium installs, updates, stops, and uninstalls signed apps and refuses invalid input', { timeout: 100_000 }, async t => {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const core = resolve(process.env.CORE_WORKSPACE || '../WebOS');
  const { buildAppDistribution, buildSampleDistribution, signAppDocument } = await import(pathToFileURL(join(core, 'scripts/build-app-distribution.mjs')));
  const root = await mkdtemp(join(tmpdir(), 'autooai-app-catalog-test-'));
  let context;
  t.after(async () => {
    await context?.close();
    assert.equal(dirname(root), resolve(tmpdir()));
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 });
  });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rotation = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const generated = join(root, 'distribution');
  const initial = await buildSampleDistribution({ key: privateKey, sequence: 1, output: generated });
  const initialCatalog = await readFile(join(generated, 'catalog.json'));
  const initialSource = await readFile(join(generated, initial.tag, 'app.js'));
  const assets = new Map([
    [`${repo}${initial.tag}/app-manifest.json`, await readFile(join(generated, initial.tag, 'app-manifest.json'))],
    [`${repo}${initial.tag}/app.js`, initialSource],
  ]);
  const initialDocument = JSON.parse(Buffer.from(JSON.parse(initialCatalog).body, 'base64'));
  const initialEntry = initialDocument.apps[0];
  function publish(sequence, entry, revokedManifestDigests = []) {
    return signAppDocument({ ...initialDocument, sequence, apps: [entry], revokedManifestDigests }, privateKey);
  }
  function version(version, source, capabilities = ['host.capabilities', 'sample.records'], entry = initialEntry) {
    const hostApiVersion = capabilities.includes('sample.read') ? 1 : 3;
    const manifest = signAppDocument({
      schemaVersion: 1, type: 'app-package', id: entry.id, version, minimumHostVersion: '0.1.0', hostApiVersion,
      runtime: hostApiVersion === 1 ? undefined : 'javascript',
      capabilities, entry: { file: 'app.js', size: source.length, sha256: digest(source) },
    }, privateKey);
    const base = `${repo}app-${entry.id}-v${version}`;
    assets.set(`${base}/app-manifest.json`, manifest);
    assets.set(`${base}/app.js`, source);
    return { ...entry, requirements: undefined, version, manifestSha256: digest(manifest) };
  }
  const invalidSignature = JSON.parse(initialCatalog);
  invalidSignature.signature = (invalidSignature.signature.startsWith('A') ? 'B' : 'A') + invalidSignature.signature.slice(1);
  let index = Buffer.from(JSON.stringify(invalidSignature));

  for (const name of ['extension', 'scripts', 'package.json', '.product', 'tsconfig.json']) {
    await cp(new URL(`../${name}`, import.meta.url), join(root, name), { recursive: true });
  }
  await symlink(resolve('node_modules'), join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  execFileSync(process.execPath, ['scripts/build.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      CORE_APP_PUBLIC_KEY_B64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      CORE_APP_ROTATION_PUBLIC_KEY_B64: rotation.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    },
  });
  const extension = join(root, 'dist', 'WebOS');
  context = await chromium.launchPersistentContext(join(root, 'profile'), {
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  });
  let sandboxNetworkAttempts = 0;
  let beforeCatalogResponse;
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('chrome-extension:')) return route.continue();
    if (url.startsWith('https://example.invalid/')) sandboxNetworkAttempts++;
    const body = url === indexUrl ? index : assets.get(url);
    const deliver = () => body ? route.fulfill({ body, contentType: 'text/plain; charset=utf-8' }) : route.abort();
    return url === indexUrl && beforeCatalogResponse ? beforeCatalogResponse().then(deliver) : deliver();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const workspace = new URL('workspace.html', worker.url()).href;
  const page = await context.newPage();
  const browserErrors = [];
  page.on('console', line => { if (line.type() === 'error') browserErrors.push(line.text()); });
  page.setDefaultTimeout(9_000);
  await page.goto(workspace);
  const desktop = page.getByRole('navigation', { name: '桌面应用' });
  await desktop.waitFor();
  const requirePairedWebOsUi = process.env.WEBOS_PAIRED_UI === 'true';
  const coreIndicator = page.locator('.rp-core-indicator[data-state="unavailable"]');
  await coreIndicator.waitFor();
  const unavailableCoreVersion = coreIndicator.locator('.rp-core-version');
  if (requirePairedWebOsUi) {
    assert.equal(await unavailableCoreVersion.count(), 0);
  } else if (await unavailableCoreVersion.count()) {
    assert.equal(await unavailableCoreVersion.textContent(), 'v—');
  }
  const oldControls = page.locator('#runtime-status-panel .kernel-controls');
  const legacy = await oldControls.count() > 0;
  if (requirePairedWebOsUi) {
    assert.equal(legacy, false);
    assert.equal(await page.locator('#runtime-status-panel').getByText('内核状态').count(), 0);
  }
  async function checkPolicy(controls) {
    await controls.getByText(/任务租约/).waitFor();
    await controls.getByLabel('调度策略').selectOption('eco');
    await page.waitForFunction(async () => (await chrome.storage.local.get('kernelPower')).kernelPower === 'eco');
    await controls.getByLabel('调度策略').selectOption('balanced');
    await page.waitForFunction(async () => (await chrome.storage.local.get('kernelPower')).kernelPower === 'balanced');
  }
  if (legacy) {
    await oldControls.locator('summary').click();
    await checkPolicy(oldControls);
    await oldControls.locator('summary').click();
  }
  assert.deepEqual(await desktop.getByRole('button').allTextContents(), ['应用中心']);
  for (const height of [420, 560]) {
    await page.setViewportSize({ width: 1000, height });
    const positions = await desktop.evaluate(grid => {
      const probes = Array.from({ length: 5 }, () => grid.firstElementChild.cloneNode(true));
      grid.append(...probes);
      try {
        return Array.from(grid.children, item => {
          const { x, y } = item.getBoundingClientRect();
          return { x, y };
        });
      } finally {
        probes.forEach(probe => probe.remove());
      }
    });
    const rows = height === 420 ? 2 : 4;
    for (let index = 1; index < rows; index++) {
      assert.equal(positions[index].x, positions[0].x);
      assert.ok(positions[index].y > positions[index - 1].y);
    }
    assert.ok(positions[rows].x > positions[0].x);
    assert.equal(positions[rows].y, positions[0].y);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const gear = page.getByRole('navigation', { name: '桌面导航' }).getByRole('button', { name: '设置', exact: true });
  if (await gear.isEnabled()) {
    await gear.press('Enter');
    const settings = page.getByRole('region', { name: '系统设置', exact: true });
    const tabs = settings.locator('.system-settings-nav-item');
    await tabs.first().waitFor();
    assert.equal(await tabs.count(), legacy ? 14 : 15);
    for (const tab of await tabs.all()) {
      await tab.click();
      assert.equal(await settings.locator('h1').innerText(), await tab.innerText());
    }
    if (!legacy) {
      await settings.getByRole('button', { name: '内核状态' }).click();
      const controls = settings.locator('.system-settings-kernel');
      await checkPolicy(controls);
      assert.equal(await controls.getByRole('checkbox').count(), 0);
      await controls.getByRole('button', { name: '复制诊断' }).waitFor();
    }
    await settings.getByRole('button', { name: '更新和还原' }).click();
    await settings.getByText(extensionVersion, { exact: true }).waitFor();
    await settings.locator('button').filter({ hasText: '安全性' }).click();
    const corner = await settings.locator('.mt-resize-se').boundingBox();
    await page.mouse.move(corner.x + 3, corner.y + 3);
    await page.mouse.down();
    await page.mouse.move(corner.x - 210, corner.y + 3, { steps: 8 });
    await page.mouse.up();
    const metrics = settings.locator('.system-settings-rows--metrics .system-settings-row');
    assert.equal(await metrics.count(), 3);
    assert.ok(await metrics.evaluateAll(rows => rows.every(row =>
      row.querySelector('.system-settings-row-value').getBoundingClientRect().bottom <=
        row.querySelector('strong').getBoundingClientRect().top)));
    await page.keyboard.press('Alt+Shift+w');
    await settings.waitFor({ state: 'hidden' });
    assert.ok(await gear.evaluate(element => element === document.activeElement));
  }
  for (const title of ['应用中心']) {
    await desktop.getByRole('button', { name: title, exact: true }).click();
    const window = page.getByRole('region', { name: title, exact: true });
    assert.equal(await window.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)');
    await page.getByRole('button', { name: '关闭' + title, exact: true }).click();
  }
  await page.locator('#desktop-app-center').click();
  const button = name => page.getByRole('button', { name, exact: true });
  // 兼容旧版短标签和新版包含应用名称的标签，卡片操作始终限定在目标应用内。
  const install = (scope, title) => scope.getByRole('button', { name: '安装' + title, exact: true })
    .or(scope.getByRole('button', { name: '安装', exact: true }));
  const sampleCard = page.locator('.signed-app-card').filter({ has: button('查看安全中心详情') });
  const upgrade = version => sampleCard.getByRole('button', { name: '更新安全中心至 ' + version, exact: true })
    .or(sampleCard.getByRole('button', { name: '更新至 ' + version, exact: true }));
  const visible = text => page.getByText(text, { exact: true }).waitFor();
  const refresh = () => button('刷新目录').click();
  async function assertLocal(version) {
    const data = await page.evaluate(async () => (await chrome.storage.local.get('autoOaiAppCatalogV1')).autoOaiAppCatalogV1);
    assert.deepEqual(data?.apps.map(app => app.entry.version) ?? [], version ? [version] : []);
  }

  try {
    await visible('应用签名验证失败。');
    assert.equal(await page.getByRole('button', { name: /^安装/ }).count(), 0);
    index = initialCatalog;
    if (initialEntry.requirements) {
      const future = { ...initialEntry, id: 'future', title: '新版工具',
        requirements: { ...initialEntry.requirements, minimumHostVersion: '99.0.0' } };
      index = signAppDocument({ ...initialDocument, apps: [initialEntry, future] }, privateKey);
    }
    await refresh();
    if (initialEntry.requirements) {
      await button('查看新版工具详情').click();
      await page.getByText(/需要宿主 v99\.0\.0/).waitFor();
      assert.equal(await button('安装新版工具').count(), 0);
      await button('返回应用列表').click();
    }
    await button('查看安全中心详情').click();
    await visible('应用介绍');
    await visible('隔离运行');
    await button('已安装').click();
    await visible('暂无已安装应用。');
    await page.locator('.app-preview-side').getByRole('button', { name: '全部应用', exact: true }).click();
    await button('查看安全中心详情').click();
    await button('实用效率').click();
    await page.getByRole('heading', { name: '实用效率', exact: true }).waitFor();
    await button('查看安全中心详情').click();
    await button('最新发布').click();
    await page.getByRole('heading', { name: '最新发布', exact: true }).waitFor();
    await button('查看安全中心详情').click();
    const search = page.getByRole('textbox', { name: '搜索应用', exact: true });
    await search.fill('不存在的应用');
    await visible('没有符合条件的应用。');
    await search.fill('安全中心');
    await button('查看安全中心详情').click();
    await visible('应用介绍');
    await button('返回应用列表').click();
    await install(sampleCard, '安全中心').press('Enter');
    const initialConsent = page.getByRole('alertdialog');
    await initialConsent.waitFor();
    await initialConsent.getByRole('button', { name: '授权并安装', exact: true }).waitFor();
    await initialConsent.getByRole('button', { name: '拒绝授权', exact: true }).waitFor();
    assert.equal(await button('拒绝授权').evaluate(element => element === document.activeElement), true);
    await button('拒绝授权').press('Enter');
    await visible('已拒绝授权，安装已取消。');
    assert.equal(await install(sampleCard, '安全中心').evaluate(element => element === document.activeElement), true);
    await assertLocal(null);
    await install(sampleCard, '安全中心').click();
    await button('授权并安装').click();
    await button('运行').click();
    await visible('安全能力概览');
    await visible('合成测试数据 · 5 条');

    const updatedSource = Buffer.from(initialSource.toString().replace('安全能力概览', '更新后的安全能力概览'));
    const updated = version('1.2.0', updatedSource);
    index = publish(2, updated);
    const updatedPath = `${repo}app-${updated.id}-v${updated.version}/app.js`;
    assets.set(updatedPath, Buffer.alloc(updatedSource.length, 32));
    await refresh();
    await upgrade('1.2.0').click();
    await visible('应用脚本的大小或 SHA-256 校验失败。');
    await assertLocal('1.1.0');
    assets.set(updatedPath, updatedSource);
    await upgrade('1.2.0').click();
    const consent = page.getByRole('alertdialog');
    await consent.waitFor();
    index = publish(3, updated, [updated.manifestSha256]);
    await refresh();
    await consent.waitFor({ state: 'hidden' });
    const approved = version('1.2.1', updatedSource);
    index = publish(4, approved, [updated.manifestSha256]);
    await refresh();
    await upgrade('1.2.1').click();
    await button('授权并安装').click();
    await button('运行').click();
    await visible('更新后的安全能力概览');
    assert.equal(await page.evaluate(() => chrome.runtime.getManifest().version), extensionVersion);
    assert.equal(page.url(), workspace);

    await button('停用').click();
    await visible('已安装 1.2.1 · 已停用');
    assert.ok(await button('运行').isDisabled());
    await page.reload();
    await page.locator('#desktop-app-center').click();
    await visible('已安装 1.2.1 · 已停用');
    await button('启用').click();
    await visible('已安装 1.2.1 · 已启用');

    const legacySource = Buffer.from(`self.onmessage = ({ data }) => {
      if (data.type === 'start') self.postMessage({ type: 'request', requestId: 1, method: 'sample.read' });
      else if (data.type === 'response' && data.requestId === 1) self.postMessage({
        type: 'error', message: data.error ? '读取测试数据的权限已拒绝。' : '意外读取到数据。',
      });
    };`);
    const denied = version('1.3.0', legacySource, []);
    const firstRevocation = [updated.manifestSha256];
    const revocations = [...firstRevocation, denied.manifestSha256];
    index = publish(5, denied, firstRevocation);
    await refresh();
    await upgrade('1.3.0').click();
    await button('确认安装').click();
    await button('运行').click();
    await visible('读取测试数据的权限已拒绝。');

    index = publish(6, denied, revocations);
    await refresh();
    await visible('已安装 1.3.0 · 已撤销');
    assert.ok(await button('运行').isDisabled());
    index = publish(5, denied, firstRevocation);
    await refresh();
    await visible('应用目录版本已回退，或同一序号包含不同内容。');

    const isolationProbe = version('1.4.0', Buffer.from(`self.onmessage = async () => {
      let blocked = false;
      try { await fetch('https://example.invalid/sandbox-probe'); } catch { blocked = true; }
      self.postMessage({ type: 'result', title: self.location.origin === 'null' && !globalThis.chrome?.runtime && blocked
        ? '沙箱隔离验证通过' : '沙箱隔离异常', rows: [] });
    };`), []);
    index = publish(7, isolationProbe, revocations);
    await refresh();
    await upgrade('1.4.0').click();
    await button('确认安装').click();
    await button('运行').click();
    await visible('沙箱隔离验证通过');
    assert.equal(sandboxNetworkAttempts, 0);

    const sparse = version('1.5.0', Buffer.from("self.onmessage = () => self.postMessage({type: 'result', title: '空槽', rows: Array(1)});"), []);
    index = publish(8, sparse, revocations);
    await refresh();
    await upgrade('1.5.0').click();
    await button('确认安装').click();
    await button('运行').click();
    await visible('应用返回了无效的测试结果。');

    const loop = version('1.6.0', Buffer.from('self.onmessage = () => { while (true) {} };'), []);
    index = publish(9, loop, revocations);
    await refresh();
    await upgrade('1.6.0').click();
    await button('确认安装').click();
    await button('运行').click();
    await button('刷新目录').click({ timeout: 3000 });
    await visible('沙箱应用运行超时，已终止。');
    assert.equal(await page.locator('iframe[title="应用沙箱"]').count(), 0);
    await button('运行').click();
    await page.locator('iframe[title="应用沙箱"]').waitFor({ state: 'attached' });
    await button('停用').click();
    await visible('应用运行已停止。');
    assert.equal(await page.locator('iframe[title="应用沙箱"]').count(), 0);
    await button('卸载').click();
    await button('已安装').click();
    await visible('暂无已安装应用。');
    await assertLocal(null);

    const packages = await buildAppDistribution({ key: rotation.privateKey, sequence: 10, output: generated });
    const app = packages.find(bundle => bundle.entry.id === 'sandbox-sample');
    for (const file of ['app-manifest.json', 'app.js']) {
      assets.set(`${repo}${app.tag}/${file}`, await readFile(join(generated, app.tag, file)));
    }
    index = signAppDocument({
      ...initialDocument, sequence: 10, apps: [app.entry], revokedManifestDigests: revocations,
    }, rotation.privateKey);
    await page.locator('.signed-app-center').getByRole('button', { name: '全部应用', exact: true }).click();
    await refresh();
    await install(sampleCard, '安全中心').click();
    await button('授权并安装').click();
    await button('运行').click();
    await visible('安全能力概览');
    await visible('标签页 · 支持');
    await visible('合成测试数据 · 5 条');

    const desktopCases = [
      ['location-check', 'AutoOAI', '核验任务', 'location-check.json', '授权并安装'],
      ['workspace-settings', '文件管理', '将文件夹拖拽到此处', 'desktop.json', '确认安装'],
      ['fetcher', '下载', '无任务', 'desktop.json', '确认安装'],
    ];
    const entries = [];
    const adapters = ['xhs-adapter', 'doubao-adapter'];
    for (const id of adapters) {
      const pkg = packages.find(bundle => bundle.entry.id === id);
      entries.push(pkg.entry);
      for (const asset of ['app-manifest.json', 'site-adapter.json']) {
        assets.set(`${repo}${pkg.tag}/${asset}`, await readFile(join(generated, pkg.tag, asset)));
      }
    }
    for (const [id, , , file] of desktopCases) {
      const pkg = packages.find(bundle => bundle.entry.id === id);
      entries.push(pkg.entry);
      for (const asset of ['app-manifest.json', file]) {
        assets.set(`${repo}${pkg.tag}/${asset}`, await readFile(join(generated, pkg.tag, asset)));
      }
    }
    index = signAppDocument({
      ...initialDocument, sequence: 11, apps: entries, revokedManifestDigests: revocations,
    }, rotation.privateKey);
    await refresh();
    if (requirePairedWebOsUi) {
      await button('查看小红书详情').waitFor();
      const viewport = page.viewportSize();
      try {
        for (const width of [1280, 760, 360]) {
          await page.setViewportSize({ width, height: 720 });
          const layout = await page.locator('.signed-app-list').evaluate(async list => {
            const cards = [...list.querySelectorAll('.signed-app-card')];
            await Promise.all(cards.map(card => card.querySelector('img')?.decode()));
            return cards.map(card => {
              const rect = card.getBoundingClientRect();
              const icon = card.querySelector('.signed-app-icon').getBoundingClientRect();
              const title = card.querySelector('.signed-app-card-main').getBoundingClientRect();
              return { x: rect.x, y: rect.y, height: rect.height, width: card.clientWidth,
                scrollWidth: card.scrollWidth, iconHeight: icon.height,
                titleOverlapsIcon: title.left < icon.right, iconLoaded: !!card.querySelector('img')?.naturalWidth };
            });
          });
          assert.equal(layout.length, 6);
          for (const card of layout) {
            assert.ok(card.iconLoaded);
            assert.ok(card.scrollWidth <= card.width + 1);
            assert.equal(card.titleOverlapsIcon, false);
            assert.equal(card.iconHeight, width === 360 ? 44 : 52);
          }
          if (width === 1280) assert.equal(layout[0].y, layout[1].y);
          assert.ok(width === 1280 ? layout[1].x > layout[0].x : layout[1].y > layout[0].y);
          assert.equal(layout[0].height, layout[1].height);
        }
      } finally {
        if (viewport) await page.setViewportSize(viewport);
      }
    }
    for (const [id, title] of [['xhs-adapter', '小红书'], ['doubao-adapter', '豆包']]) {
      const card = page.locator('.signed-app-card').filter({ has: page.getByText(title, { exact: true }) });
      await install(card, title).click();
      await button('确认安装').click();
      await card.getByText('已安装 1.0.0 · 已启用', { exact: true }).waitFor();
    }
    for (const [id, title, content, , confirmation] of desktopCases) {
      const card = page.locator('.signed-app-card').filter({ has: page.getByText(title, { exact: true }) });
      const shortcut = page.locator('#desktop-' + id);
      assert.equal(await shortcut.count(), 0);
      await install(card, title).click();
      await button(confirmation).click();
      await shortcut.click();
      const window = page.getByRole('region', { name: title, exact: true });
      await window.getByText(content, { exact: true }).waitFor();
      if (requirePairedWebOsUi && initialEntry.requirements && id === 'fetcher') {
        await button('最小化' + title).click();
        await button('最小化应用中心').click();
        await gear.press('Enter');
        await button('内核状态').click();
        await button('刷新实例').click();
        await page.locator('.kernel-instance').filter({ hasText: '窗口 · ' + title }).getByText('已挂起').waitFor();
        await page.keyboard.press('Alt+Shift+w');
        await button('切换到应用中心').click();
        await button('切换到' + title).click();
        await window.getByText(content, { exact: true }).waitFor();
      }
      if (id === 'location-check') {
        await button('切换到应用中心').click();
        await card.getByRole('button', { name: '停用', exact: true }).click();
        await window.getByText('应用已停用、卸载或撤销。', { exact: true }).waitFor();
        assert.equal(await window.getByText(content, { exact: true }).count(), 0);

        // Enable checks the catalog first. Hold the open window's separate launch check.
        const { promise, resolve: releaseCatalog } = Promise.withResolvers();
        let requests = 0;
        beforeCatalogResponse = () => ++requests === 1 ? Promise.resolve() : promise;
        try {
          await card.getByRole('button', { name: '启用', exact: true }).click();
          await window.getByText('正在验证应用…', { exact: true }).waitFor();
          assert.equal(await window.getByText(content, { exact: true }).count(), 0);
        } finally {
          beforeCatalogResponse = undefined;
          releaseCatalog();
        }
        await window.getByText(content, { exact: true }).waitFor();
        await button('切换到' + title).click();
      }
      await button('关闭' + title).click();
      await card.getByRole('button', { name: '停用', exact: true }).click();
      await shortcut.waitFor({ state: 'hidden' });
      await card.getByRole('button', { name: '启用', exact: true }).click();
      await shortcut.waitFor();
      await card.getByRole('button', { name: '卸载', exact: true }).click();
      await shortcut.waitFor({ state: 'hidden' });
    }
    if (requirePairedWebOsUi) {
      // 一个沙箱保持运行，另一个经 HAL 读取汇总值。停止前者不影响后者的结果。
      const waiting = version('1.0.0', Buffer.from('self.onmessage = () => {};'), [],
        { ...initialEntry, id: 'wait-demo', title: '等待示例' });
      const summary = version('1.0.0', Buffer.from(`
        self.onmessage = ({ data }) => {
          if (data.type === 'start') self.postMessage({ type: 'request', requestId: 1, method: 'system.cpu' });
          if (data.type === 'response' && data.requestId === 1 && Number.isInteger(data.value)) {
            self.postMessage({ type: 'result', title: '并行读取成功', rows: [] });
          }
        };`), ['system.cpu'], { ...initialEntry, id: 'cpu-demo', title: '处理器示例' });
      index = signAppDocument({
        ...initialDocument, sequence: 12, apps: [waiting, summary], revokedManifestDigests: revocations,
      }, rotation.privateKey);
      await refresh();
      const card = entry => page.locator('.signed-app-card').filter({ has: page.getByText(entry.title, { exact: true }) });
      for (const entry of [waiting, summary]) {
        await install(card(entry), entry.title).click();
        await button(entry === waiting ? '确认安装' : '授权并安装').click();
        await card(entry).getByRole('button', { name: '运行', exact: true }).waitFor();
      }
      await card(waiting).getByRole('button', { name: '运行', exact: true }).click();
      await page.locator('iframe[title="应用沙箱"]').waitFor({ state: 'attached' });
      await card(summary).getByRole('button', { name: '运行', exact: true }).click();
      await visible('并行读取成功');
      await button('停止运行').click();
      await visible('应用运行已停止。');
      await visible('并行读取成功');
      assert.equal(await page.locator('iframe[title="应用沙箱"]').count(), 0);
    }
    const portable = packages.find(pkg => pkg.entry.id === 'place-list');
    if (portable) {
      for (const file of ['app-manifest.json', 'app.js']) {
        assets.set(`${repo}${portable.tag}/${file}`, await readFile(join(generated, portable.tag, file)));
      }
      index = signAppDocument({
        ...initialDocument, sequence: 13, apps: [portable.entry], revokedManifestDigests: revocations,
      }, rotation.privateKey);
      await refresh();
      await button('安装地点清单预检').click();
      const bytes = assets.get(`${repo}${portable.tag}/app-manifest.json`);
      const pkg = JSON.parse(Buffer.from(JSON.parse(bytes).body, 'base64'));
      if (pkg.minimumHostVersion === '0.2.4') {
        await visible('input.text 需要声明最低宿主版本 v0.2.5 或更高。');
        assert.equal(await button('授权并安装').count(), 0);
      } else {
        await button('授权并安装').click();
        await button('输入文本').click();
        await page.getByRole('textbox', { name: '本次运行的文本' }).fill('北京\n上海\n 北京 ');
        await button('运行').click();
        await visible('可用地点 2 个');
      }
    }
  } catch (error) {
    t.diagnostic(JSON.stringify(browserErrors));
    t.diagnostic(await page.locator('.signed-app-center').innerText({ timeout: 1000 }).catch(() => '应用中心不可读'));
    throw error;
  }
});
