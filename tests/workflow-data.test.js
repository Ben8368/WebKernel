import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, placesFromRows, exportCSV, searchUrl, makeJobs } from '../extension/lib/workflow-data.js';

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
