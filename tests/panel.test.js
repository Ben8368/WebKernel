import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';
import test from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {parseCSV} from '../extension/lib/workflow-data.ts';

const reason = '从画面可辨认外滩钟楼';

async function openPanel(t, {status = 'uncertain', lockAvailable = true} = {}) {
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
  const html = await readFile(new URL('./fixtures/legacy-panel.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {url: 'https://panel.example.test/', runScripts: 'outside-only'});
  const {window} = dom;
  t.after(() => window.close());
  const {document} = window;
  const token = 'LC0123456789abcdefghij';
  const aiUrl = 'https://www.doubao.com/chat/fixture';
  const sample = {index: 1, result: '匹配', confidence: '高', reason};
  let saved = {
    jobs: [{
      id: 'fixture', place: '外滩', status, phase: 'reply', aiTab: 2, aiUrl, token,
      error: '', sources: [{url: 'https://a.xhscdn.com/1'}], results: [],
    }],
  };
  window.fixtureResults = [sample];
  window.fetch = async () => Response.json({
    schemaVersion: 3, releasedAt: '2026-12-10T18:54:22.000Z', expiresAt: '2027-01-09T18:54:22.000Z',
  });
  window.matchMedia = () => ({matches: false, addEventListener() {}});
  Object.defineProperty(window.navigator, 'locks', {
    value: {request: async (_name, _options, callback) => callback(lockAvailable ? {} : null)},
  });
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

  return {
    document,
    storedJobs: () => saved.jobs,
    releaseLock: () => { lockAvailable = true; },
    async exportRows() {
      document.getElementById('export').click();
      return parseCSV(await exported.text()).slice(1);
    },
    async confirm(pending) {
      const dialog = document.getElementById('confirmation');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(dialog.open, true);
      dialog.dispatchEvent(new window.SubmitEvent('submit', {
        cancelable: true, submitter: dialog.querySelector('[value="accept"]'),
      }));
      await pending;
    },
  };
}

test('quota failure preserves the results as historical after a retry and permits clearing records', async t => {
  const panel = await openPanel(t);
  const {document} = panel;
  assert.equal(document.getElementById('build-release').textContent, '2026-12-11 02:54:22 香港时间 (UTC+8)');
  assert.equal(document.getElementById('build-expiry').textContent, '2027-01-10 02:54:22 香港时间 (UTC+8)');

  const read = [...document.querySelectorAll('button')].find(button => button.textContent === '读取已有豆包回复');
  await read.onclick();
  assert.match(document.getElementById('status').textContent, /存储已满/);
  assert.equal(panel.storedJobs()[0].status, 'uncertain');
  const currentRows = await panel.exportRows();
  assert.deepEqual(currentRows.map(row => [row[0], row[1], row[5]]), [['外滩', '已完成', reason]]);

  const retry = [...document.querySelectorAll('button')].find(button => button.textContent.includes('重新核验'));
  await panel.confirm(retry.onclick());
  assert.equal(panel.storedJobs()[0].status, 'pending');
  assert.equal(panel.storedJobs()[0].token, '');
  assert.match(document.getElementById('jobs').textContent, /历史核验结果暂存在面板/);
  const retryRows = await panel.exportRows();
  assert.deepEqual(retryRows.map(row => [row[0], row[1], row[5]]), [
    ['外滩', '待处理', ''],
    ['外滩', '历史暂存结果', reason],
  ]);

  await panel.confirm(document.getElementById('clear').onclick());
  assert.deepEqual(panel.storedJobs(), []);
  assert.equal(document.getElementById('export').disabled, true);
});

test('a panel persists interrupted tasks after acquiring the lock even if the action fails validation', async t => {
  const panel = await openPanel(t, {status: 'running', lockAvailable: false});
  const {document} = panel;
  assert.equal(panel.storedJobs()[0].status, 'running');

  panel.releaseLock();
  assert.equal(document.getElementById('consent').checked, false);
  await document.getElementById('start').onclick();

  assert.match(document.getElementById('status').textContent, /请确认图片使用及提交授权/);
  assert.match(document.getElementById('jobs').textContent, /需核对发送状态/);
  assert.equal(panel.storedJobs()[0].status, 'uncertain');
});
