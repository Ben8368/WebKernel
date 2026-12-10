import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, placesFromRows, exportCSV, searchUrl, makeJobs, navigateSearchTab, readUtf8File, jobFailureStatus } from '../extension/lib/workflow-data.ts';

test('CSV header, quoted comma, and deduplication', () => {
  assert.deepEqual(placesFromRows(parseCSV('\uFEFF编号,地点\r\n1,"上海,外滩"\r\n2,东京塔\r\n3,东京塔')), ['上海,外滩', '东京塔']);
});
test('plain rows', () => assert.deepEqual(placesFromRows([['A'], ['B'], ['A']]), ['A', 'B']));
test('CSV export guards spreadsheet formulas', () => {
  const jobs = makeJobs(['=1+2']);
  assert.ok(exportCSV(jobs).includes("'=1+2"));
});
test('search URL encodes the location', () => {
  assert.equal(new URL(searchUrl('东京 & 大阪')).searchParams.get('keyword'), '东京 & 大阪');
});

test('saved search tabs can be reused except for the overlay host or closed tabs', async t => {
  const original = globalThis.chrome;
  t.after(() => { globalThis.chrome = original; });
  const calls = [];
  globalThis.chrome = {tabs: {
    get: async id => {
      calls.push(['get', id]);
      if (id === 2) throw new Error('closed');
      return {url: searchUrl('旧地点')};
    },
    update: async id => { calls.push(['update', id]); return {id}; },
    create: async () => { calls.push(['create']); return {id: 4}; },
  }};
  assert.equal((await navigateSearchTab('外滩', 1, 1)).id, 4);
  assert.equal((await navigateSearchTab('外滩', 2, 1)).id, 4);
  assert.equal((await navigateSearchTab('外滩', 3, 1)).id, 3);
  assert.deepEqual(calls, [['create'], ['get', 2], ['create'], ['get', 3], ['update', 3]]);
});

test('file import accepts UTF-8 with BOM and reports incompatible encodings', async () => {
  assert.equal(await readUtf8File(new Blob(['\uFEFF地点\r\n东京塔'])), '地点\r\n东京塔');
  await assert.rejects(readUtf8File(new Blob([Uint8Array.of(0xb5, 0xd8)])), /另存为 UTF-8/);
  await assert.rejects(readUtf8File(new Blob([Uint8Array.of(0x41, 0)])), /另存为 UTF-8/);
});

test('only interrupted send and reply phases require manual send verification', () => {
  assert.equal(jobFailureStatus('sending'), 'uncertain');
  assert.equal(jobFailureStatus('reply'), 'uncertain');
  assert.equal(jobFailureStatus('填写核验提示词'), 'failed');
  assert.equal(jobFailureStatus('发送前检查失败'), 'failed');
});
