import assert from 'node:assert/strict';
import test from 'node:test';
import {strToU8, zipSync} from 'fflate';
import {readXlsx} from '../extension/lib/xlsx.ts';

function makeWorkbook(worksheet) {
  const files = {
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet rel:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><r><t>東京</t></r><r><t>駅</t></r><rPh><t>とうきょう</t></rPh></si></sst>',
    'xl/worksheets/sheet1.xml': worksheet,
  };
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));
  return new Blob([archive]);
}

test('XLSX reads shared, inline and numeric values from the first worksheet', async () => {
  const file = makeWorkbook(`
    <worksheet><sheetData><row>
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="inlineStr"><is><t>大阪 &lt;駅&gt; &amp; 港</t><rPh><t>おおさか</t></rPh></is></c>
      <c r="C1"><v>100</v></c>
      <c r="D1" t="inlineStr"><is><t><![CDATA[空港 & 港]]></t></is></c>
    </row></sheetData></worksheet>`);
  assert.deepEqual(await readXlsx(file), [['東京駅', '大阪 <駅> & 港', '100', '空港 & 港']]);
});

test('XLSX rejects malformed XML and document type declarations', async () => {
  await assert.rejects(readXlsx(new Blob(['not a zip'])), /ZIP 格式/);
  await assert.rejects(readXlsx(makeWorkbook('<worksheet>')), /损坏的 XML/);
  await assert.rejects(readXlsx(makeWorkbook('<!DOCTYPE worksheet><worksheet/>')), /不支持文档类型声明/);
});
