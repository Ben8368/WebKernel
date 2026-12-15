import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, rm, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function browserSystem(t) {
  const kernel = fileURLToPath(new URL('../', import.meta.url));
  const os = resolve(process.env.CORE_WORKSPACE || '../WebOS');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { compileSystem, signSystem } = await import(pathToFileURL(join(os, 'scripts/build-system.mjs')));
  const { buildAppDistribution } = await import(pathToFileURL(join(os, 'scripts/build-app-distribution.mjs')));
  const key = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
  const system = key(), app = key();
  const pub = pair => pair.publicKey.export({format:'der', type:'spki'}).toString('base64');
  const dir = await mkdtemp(join(tmpdir(), 'webkernel-browser-'));
  let context;
  t.after(async () => { await context?.close(); await rm(dir, {recursive:true, force:true, maxRetries:4}); });
  const payload = await compileSystem();
  const image = signSystem(payload, system.privateKey, {version:'1.0.0', sequence:1});
  const output = join(dir, 'distribution');
  await mkdir(output);
  const packages = await buildAppDistribution({key:app.privateKey, sequence:1, output});
  const assets = new Map();
  const repo = 'https://github.com/Ben8368/WebOS/releases/download/';
  for (const item of packages) {
    const manifest = await readFile(join(output, item.tag, 'app-manifest.json'));
    const doc = JSON.parse(Buffer.from(JSON.parse(manifest).body, 'base64'));
    if (item.entry.wpkSha256) assets.set(repo + item.tag + '/' + item.entry.id + '.wpk', await readFile(join(output, item.tag, item.entry.id + '.wpk')));
    assets.set(repo + item.tag + '/app-manifest.json', manifest);
    assets.set(repo + item.tag + '/' + doc.entry.file, await readFile(join(output, item.tag, doc.entry.file)));
  }
  const state = { image, catalog: await readFile(join(output, 'catalog.json')), offline:false };
  for (const name of ['extension','scripts','tsconfig.json','tsconfig.kernel.json','package.json']) {
    await cp(join(kernel, name), join(dir, name), {recursive:true});
  }
  await symlink(join(kernel,'node_modules'), join(dir,'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  execFileSync(process.execPath, ['scripts/build-kernel.mjs'], {cwd:dir, env:{...process.env,
    SYSTEM_PUBLIC_KEY_B64:pub(system), CORE_APP_PUBLIC_KEY_B64:pub(app)}});
  const extension = join(dir,'dist/WebKernel');
  context = await chromium.launchPersistentContext(join(dir,'profile'), {
    executablePath:process.env.CHROMIUM_EXECUTABLE || undefined, channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + extension,'--load-extension=' + extension,'--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']
  });
  await context.route('https://**/*', route => {
    if (state.offline) return route.abort();
    const url = route.request().url();
    let body = assets.get(url);
    if (url.endsWith('/os-stable/channel.json')) body = state.image.channel;
    else if (url.endsWith('/WebOS-v1.0.0.pat')) body = state.image.pat;
    else if (url.endsWith('/registry/catalog.json')) body = state.catalog;
    return body ? route.fulfill({body}) : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const url = new URL('workspace.html', worker.url()).href;
  await page.goto(url);
  const frame = page.frameLocator('iframe[title="WebOS"]');
  await frame.locator('.mt-desktop').waitFor();
  async function center() {
    await frame.locator('.icon-grid button').first().click();
    await frame.getByLabel('安装安全中心', {exact:true}).waitFor();
  }
  return {context, page, frame, url, state, assets, packages, system, app, payload, signSystem, center};
}
