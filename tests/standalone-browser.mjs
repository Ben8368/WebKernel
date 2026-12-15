import test from 'node:test';
import assert from 'node:assert/strict';
import { browserSystem } from './browser-system-fixture.mjs';

test('签名系统离线启动并拒绝篡改的本地镜像', {timeout:120000}, async t => {
  const {page, frame, state, url} = await browserSystem(t);
  await frame.locator('.mt-desktop').waitFor();
  state.offline = true;
  await page.reload();
  await frame.locator('.mt-desktop').waitFor();
  await page.goto('about:blank');
  await page.goto(url + '#recovery');
  await page.locator('input[type=file]').setInputFiles({name:'bad.pat', mimeType:'application/octet-stream', buffer:Buffer.from('{}')});
  await page.locator('#log .error').waitFor();
  assert.equal(await page.locator('iframe[title="WebOS"]').count(), 0);
});
