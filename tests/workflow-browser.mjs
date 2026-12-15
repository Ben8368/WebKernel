import test from 'node:test';
import { browserSystem } from './browser-system-fixture.mjs';

test('签名应用的核验队列在桌面重启后保留', {timeout:120000}, async t => {
  const {page, frame, center} = await browserSystem(t);
  await center();
  for (const name of ['小红书','豆包','AutoOAI']) {
    await frame.getByLabel('安装' + name, {exact:true}).click();
    await frame.getByRole('button', {name:/^(授权并安装|确认安装)$/}).click();
    await frame.getByLabel('安装' + name, {exact:true}).waitFor({state:'detached'});
  }
  await frame.locator('#desktop-location-check').click();
  await frame.getByLabel(/或粘贴地点/).fill('本地测试地点');
  await frame.getByText('加入队列').click();
  await frame.getByText(/本地测试地点 · 待处理/).waitFor();
  await page.reload();
  await frame.locator('#desktop-location-check').click();
  await frame.getByText(/本地测试地点 · 待处理/).waitFor();
});
