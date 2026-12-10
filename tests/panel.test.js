import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';
import test from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

test('a quota failure after receiving a reply preserves the export and permits clearing records', async t => {
  const bundle = await build({
    entryPoints: ['extension/panel.ts'],
    platform: 'browser', format: 'esm', target: 'chrome120', bundle: true, write: false,
    plugins: [{
      name: 'core-fixture',
      setup(builder) {
        builder.onResolve({filter: /^\.\/lib\/core-client$/}, () => ({path: 'core', namespace: 'fixture'}));
        builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: `
          export async function assertCoreReady() {}
          export async function getCorePrompt() { throw new Error('Unexpected send'); }
          export async function parseCoreReply() { return globalThis.fixtureResults; }
        `}));
      },
    }],
  });
  const html = await readFile(new URL('../extension/panel.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {url: 'https://panel.example.test/', runScripts: 'outside-only'});
  const {window} = dom;
  t.after(() => window.close());
  const {document} = window;
  const token = 'LC0123456789abcdefghij';
  const aiUrl = 'https://www.doubao.com/chat/fixture';
  const sample = {index: 1, result: '匹配', confidence: '高', reason: '核验结果'};
  let saved = {
    jobs: [{
      id: 'fixture', place: '外滩', status: 'uncertain', phase: 'reply', aiTab: 2, aiUrl, token,
      error: '', sources: [{url: 'https://a.xhscdn.com/1'}], results: [],
    }],
  };
  window.fixtureResults = [sample];
  window.fetch = async () => Response.json({
    schemaVersion: 3, releasedAt: '2026-12-10T18:54:22.000Z', expiresAt: '2027-01-09T18:54:22.000Z',
  });
  window.matchMedia = () => ({matches: false, addEventListener() {}});
  Object.defineProperty(window.navigator, 'locks', {value: {request: async (_name, _options, callback) => callback({})}});
  window.chrome = {
    runtime: {getManifest: () => ({version: '0.1.0'}), getURL: path => path},
    storage: {
      onChanged: {addListener() {}},
      local: {
        get: async key => ({[key]: structuredClone(saved)}),
        set: async ({locationChecker_v1: next}) => {
          if (next.jobs.some(job => job.status === 'done')) throw new Error('QUOTA_BYTES quota exceeded');
          saved = structuredClone(next);
        },
      },
    },
    tabs: {get: async () => ({status: 'complete', url: aiUrl})},
    scripting: {executeScript: async ({args}) => {
      assert.equal(args[0], 'reply');
      return [{result: {url: aiUrl, text: `END_${token}`}}];
    }},
  };
  window.Blob = Blob;
  let exported;
  window.URL.createObjectURL = blob => { exported = blob; return 'blob:fixture'; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = () => {};
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  await new Script(`(async () => {${bundle.outputFiles[0].text}})()`).runInContext(dom.getInternalVMContext());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.getElementById('build-release').textContent, '2026-12-11 02:54:22 香港时间 (UTC+8)');
  assert.equal(document.getElementById('build-expiry').textContent, '2027-01-10 02:54:22 香港时间 (UTC+8)');

  const read = [...document.querySelectorAll('button')].find(button => button.textContent === '读取已有豆包回复');
  await read.onclick();
  assert.match(document.getElementById('status').textContent, /存储已满/);
  assert.equal(saved.jobs[0].status, 'uncertain');
  document.getElementById('export').click();
  assert.match(await exported.text(), /核验结果/);

  const clear = document.getElementById('clear').onclick();
  const dialog = document.getElementById('confirmation');
  await new Promise(resolve => setImmediate(resolve));
  dialog.dispatchEvent(new window.SubmitEvent('submit', {
    cancelable: true, submitter: dialog.querySelector('[value="accept"]'),
  }));
  await clear;
  assert.deepEqual(saved.jobs, []);
  assert.equal(document.getElementById('export').disabled, true);
});
