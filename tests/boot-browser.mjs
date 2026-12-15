import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, sign, generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cp, symlink, writeFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const repo = 'https://github.com/Ben8368/WebOS/releases/download/';
const branch = 'https://raw.githubusercontent.com/Ben8368/WebOS/main/';
const wasmPath = 'target/wasm32-unknown-unknown/release/webos.wasm';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = async (file) => JSON.parse(await readFile(file, 'utf8'));

const searchPage =
  '<meta charset="utf-8">' +
  Array.from(
    { length: 5 },
    (_, index) =>
      '<section class="note-item"><a class="cover" href="/explore/fixture-' +
      index +
      '"><img width="160" height="160" src="https://img.xhscdn.com/' +
      index +
      '.webp"></a></section>',
  ).join('');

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

test('Chromium 引导、应用中心、离线启动及双槽恢复', { timeout: 120000 }, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const root = resolve(process.env.CORE_WORKSPACE || '../WebOS');
  const { compileSystem, signSystem } = await import(pathToFileURL(join(root, 'scripts/build-system.mjs')));
  const { buildAppDistribution } = await import(pathToFileURL(join(root, 'scripts/build-app-distribution.mjs')));
  const key = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const system = key(),
    app = key();
  const { createPublicKey } = await import('node:crypto');
  const pub = (key) => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
  const temp = await mkdtemp(join(tmpdir(), 'webkernel-boot-'));
  let context;
  t.after(async () => {
    await context?.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 4 });
  });
  const assets = new Map(),
    privateKey = key(),
    releasedAt = new Date(Date.now() - 5000).toISOString();
  // Real signed runtime and build lease, with no external network or production keys.
  const wasm = await readFile(join(root, wasmPath));
  const cargo = await readFile(join(root, 'Cargo.toml'), 'utf8');
  const coreVersion = cargo.match(/^version\s*=\s*"([\d.]+)"/m)[1];
  const corePath = repo + 'v' + coreVersion + '/';
  const wasmHash = hash(wasm);
  const wasmManifest = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      abiVersion: 1,
      coreVersion,
      tagName: 'v' + coreVersion,
      minimumExtensionVersion: '0.1.0',
      publishedAt: releasedAt,
      wasm: { url: corePath + 'core.wasm', size: wasm.length, sha256: wasmHash },
    }),
  );
  const { artifactName, version } = await json(new URL('../package.json', import.meta.url));
  const nextExtensionVersion = `${Number(version.split('.')[0]) + 1}.0.0`;
  assets.set(corePath + 'core.wasm', wasm);
  assets.set(corePath + 'runtime-manifest.json', wasmManifest);
  assets.set(corePath + 'runtime-manifest.sig', sign('RSA-SHA256', wasmManifest, privateKey).toString('base64'));
  assets.set(
    branch + 'runtime-config.json',
    JSON.stringify({
      schemaVersion: 2,
      enabled: true,
      minimumExtensionVersion: version,
      minimumCoreVersion: coreVersion,
      latestCoreVersion: coreVersion,
      releaseWindows: { [version]: releasedAt, [nextExtensionVersion]: releasedAt },
      releaseBuildIds: { [version]: 'github-release-42', [nextExtensionVersion]: 'github-release-43' },
      revokedBuildIds: [],
    }),
  );

  const payload = await compileSystem();
  const images = [
    signSystem(payload, system, { version: '1.0.0', sequence: 1 }),
    signSystem({ ...payload, desktop: 'throw Error("test failure")' }, system, { version: '1.0.1', sequence: 2 }),
  ];
  const packages = await buildAppDistribution({ key: app, output: temp, sequence: 1 });
  // 为合成站点预留路由接管时间，所有外部 DNS 已禁用。
  const background = join(temp, 'extension', 'background-entry.ts');
  const signer = key();
  const event = join(temp, 'release.json');
  await writeFile(
    event,
    JSON.stringify({
      action: 'published',
      release: { id: 42, draft: false, prerelease: false, tag_name: 'v' + version, published_at: releasedAt },
    }),
  );
  for (const name of ['extension', 'scripts', 'tsconfig.json', 'tsconfig.kernel.json', 'package.json'])
    await cp(resolve(name), join(temp, name), { recursive: true });
  await writeFile(
    background,
    (await readFile(background, 'utf8')) +
      "\nconst createTab = chrome.tabs.create.bind(chrome.tabs);\nchrome.tabs.create = async options => {\n  if (!options.url?.startsWith('https://www.')) return createTab(options);\n  const tab = await createTab({ ...options, url: 'about:blank' });\n  await new Promise(resolve => setTimeout(resolve, 500));\n  return chrome.tabs.update(tab.id, { url: options.url });\n};\n",
  );
  await symlink(
    resolve('node_modules'),
    join(temp, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  execFileSync(process.execPath, ['scripts/build-kernel.mjs', '--release'], {
    cwd: temp,
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: 'release',
      GITHUB_EVENT_PATH: event,
      GITHUB_SHA: 'a'.repeat(40),
      BUILD_SIGNING_PRIVATE_KEY_B64: Buffer.from(signer.export({ format: 'pem', type: 'pkcs8' })).toString(
        'base64',
      ),
      CORE_RUNTIME_PUBLIC_KEY_B64: pub(privateKey),
      CHROME_EXTENSION_PUBLIC_KEY_B64: pub(key()),
      SYSTEM_PUBLIC_KEY_B64: pub(system),
      CORE_APP_PUBLIC_KEY_B64: pub(app),
    },
  });
  const dir = join(temp, 'dist', artifactName);
  const manifest = await json(join(dir, 'manifest.json'));
  manifest.host_permissions.push(...payload.modules.flatMap((m) => m.origins || []));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  const photo = await readFile(join(root, 'public/static/wallpaper.webp'));
  context = await chromium.launchPersistentContext(join(temp, 'profile'), {
    headless: true,
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + dir,
      '--load-extension=' + dir,
    ],
    viewport: { width: 1024, height: 720 },
  });
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const url = sw.url().replace('background.js', 'workspace.html');
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 300));
  });
  let offline = false,
    latest = 0,
    downloads = 0;
  await context.route('https://**/*', async (route) => {
    const url = route.request().url();
    const name = new URL(url).pathname;
    if (offline) return route.abort();
    if (assets.has(url)) return route.fulfill({ body: assets.get(url) });
    if (url.startsWith('https://img.xhscdn.com/'))
      return route.fulfill({ body: photo, contentType: 'image/webp' });
    if (url.startsWith('https://www.xiaohongshu.com/'))
      return route.fulfill({ body: searchPage, contentType: 'text/html' });
    if (url.startsWith('https://www.doubao.com/'))
      return route.fulfill({ body: chatPage, contentType: 'text/html' });
    if (name.endsWith('channel.json')) return route.fulfill({ body: images[latest].channel });
    if (name.endsWith('.pat')) {
      downloads++;
      return route.fulfill({ body: images[latest].pat });
    }
    if (name.endsWith('/catalog.json')) return route.fulfill({ body: await readFile(join(temp, 'catalog.json')) });
    const item = packages.find((p) => name.includes('/' + p.tag + '/'));
    if (item) return route.fulfill({ body: await readFile(join(temp, item.tag, name.split('/').pop())) });
    return route.abort();
  });
  await page.goto(url + '#demo');
  if (process.env.BOOT_PREVIEW) await page.screenshot({ path: join(process.env.BOOT_PREVIEW, 'boot.png') });
  await page.getByText('模拟系统安装').click();
  await page.getByText('8%').waitFor();
  await page.getByText('重新演示').click();
  assert.equal(await page.locator('progress').getAttribute('value'), '0');
  const frame = page.frameLocator('iframe[title="WebOS"]');
  async function ready() {
    try {
      await frame.locator('.mt-desktop').waitFor({ timeout: 22000 });
    } catch (err) {
      console.log(await page.locator('main').textContent());
      throw err;
    }
    if (process.env.BOOT_PREVIEW) await page.screenshot({ path: join(process.env.BOOT_PREVIEW, 'desktop.png') });
  }
  await page.goto('about:blank');
  await page.goto(url);
  await ready();
  page.setDefaultTimeout(6000);
  await frame.locator('.icon-grid button').first().click();
  for (const name of ['小红书', '豆包', 'AutoOAI', '安全中心']) {
    await frame.getByLabel('安装' + name, { exact: true }).click();
    await frame.getByRole('button', { name: /^(授权并安装|确认安装)$/ }).click();
    await frame.getByLabel('安装' + name, { exact: true }).waitFor({ state: 'detached' });
  }
  await frame
    .locator('.signed-app-card')
    .filter({ hasText: '安全中心' })
    .getByText('运行', { exact: true })
    .click();
  await frame.locator('.signed-app-result').getByText(/CPU/).first().waitFor();
  await frame
    .locator('.signed-app-card')
    .filter({ hasText: 'AutoOAI' })
    .getByText('打开', { exact: true })
    .click();
  await frame.getByLabel(/或粘贴地点/).fill('杭州西湖');
  await frame.getByText('加入队列').click();
  await frame.locator('summary').filter({ hasText: '杭州西湖 · 待处理' }).waitFor();
  await frame.getByRole('checkbox').check();
  await frame.getByText('开始核验').click();
  try {
    await frame.locator('summary').filter({ hasText: '运行中' }).waitFor();
    const isDoubaoPage = (page) => {
      try { return new URL(page.url()).origin === 'https://www.doubao.com'; }
      catch { return false; }
    };
    for (let i = 0; i < 120 && !context.pages().some(isDoubaoPage); i++)
      await page.waitForTimeout(120);
    const chat = context.pages().find(isDoubaoPage);
    assert.ok(chat, '必须打开合成会话');
    await chat.waitForURL(/fixture-/, { timeout: 20000 });
    const sent = await chat.evaluate(() => JSON.parse(localStorage.getItem('sends')));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].attachments, 5);
    // 关闭桌面后，独立的后台应继续读取并持久化结果。
    await page.goto('about:blank');
    await chat.evaluate((token) => window.seedReply(token), sent[0].token);
    await page.waitForTimeout(4800);
    await page.goto(url);
    await ready();
    await frame.locator('#desktop-location-check').click();
    await frame.locator('summary').filter({ hasText: '杭州西湖 · 完成' }).waitFor({ timeout: 16000 });
  } catch (error) {
    console.log(
      (
        await frame
          .locator('.auto-oai-app')
          .textContent()
          .catch(() => '')
      ).slice(-1000),
    );
    throw error;
  }
  assert.equal(downloads, 1);
  offline = true;
  await page.reload();
  await ready();
  assert.equal(downloads, 1);
  offline = false;
  latest = 1;
  await page.reload();
  await ready();
  await page.waitForFunction(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open('webkernel-boot-v1');
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise((resolve) => {
      const r = db.transaction('state').objectStore('state').get('queue');
      r.onsuccess = () => {
        db.close();
        resolve(r.result?.pending === 'B');
      };
    });
  });
  await page.reload();
  await ready();
  assert.match(await page.locator('#log').textContent(), /槽 B 启动失败/);
  await frame.locator('#desktop-location-check').click();
  await frame.locator('summary').filter({ hasText: '杭州西湖 · 完成' }).waitFor();
  await page.goto('about:blank');
  await page.goto(url + '#recovery');
  const upload = page.locator('input[type=file]');
  await upload.setInputFiles({ name: 'bad.pat', mimeType: 'application/octet-stream', buffer: Buffer.from('{}') });
  await page.locator('#log .error').waitFor();
  await upload.setInputFiles({
    name: 'good.pat',
    mimeType: 'application/octet-stream',
    buffer: signSystem(payload, system, { version: '1.0.2', sequence: 3 }).pat,
  });
  await ready();
  assert.match(await page.locator('#log').textContent(), /v1\.0\.2/);
});
