import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import test from 'node:test';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

async function page(t, url, html) {
  const dom = new JSDOM(html, {url, runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const {window} = dom;
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get() { return this.textContent; },
  });
  window.HTMLElement.prototype.getBoundingClientRect = () => ({width: 150, height: 150});
  for (const image of window.document.images) {
    Object.defineProperties(image, {
      complete: {value: true}, naturalWidth: {value: 150}, naturalHeight: {value: 150},
    });
  }
  return dom;
}

const bundle = await build({
  entryPoints: ['extension/adapters/xhs.ts', 'extension/adapters/doubao.ts'],
  platform: 'browser', format: 'cjs', target: 'chrome120', bundle: true, write: false,
  outdir: 'dist/test-adapters',
});
const adapters = new Map(bundle.outputFiles.map(file => {
  const module = {exports: {}};
  new Script(file.text).runInNewContext({module});
  return Object.entries(module.exports)[0];
}));

function injected(dom, name) {
  // Chrome serializes only the injected function. Its bundle scope is unavailable.
  return new Script(`(${adapters.get(name).toString()})`).runInContext(dom.getInternalVMContext());
}

test('injected Xiaohongshu adapter reads five distinct covers and stops for verification', async t => {
  const cards = Array.from({length: 6}, (_, index) =>
    `<section><a class="cover" href="/explore/${index}"><img src="https://a.xhscdn.com/${index}"></a></section>`);
  const dom = await page(t, 'https://www.xiaohongshu.com/search_result?keyword=Shanghai', cards.join(''));
  const readSearch = injected(dom, 'readSearch');
  assert.equal(readSearch('Shanghai', 'section', 'img').images.length, 5);
  assert.match(readSearch('Tokyo', 'section', 'img').error, /搜索词已改变/);
  const dialog = dom.window.document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.textContent = '请完成验证码';
  dom.window.document.body.append(dialog);
  assert.match(readSearch('Shanghai', 'section', 'img').error, /安全验证/);
});

test('injected Doubao adapter requires five attachments and matching draft before send', async t => {
  const config = {editor: 'textarea', send: '#send', attachments: 'img', reply: 'article'};
  const token = 'LC0123456789abcdefghij';
  const dom = await page(t, 'https://www.doubao.com/chat/fixture',
    `<main><textarea></textarea><button id="send">发送</button>${'<img>'.repeat(5)}</main>
     <article>END_${token}</article>`);
  const document = dom.window.document;
  const action = injected(dom, 'doubaoPage');
  const send = document.querySelector('#send');
  let clicks = 0;
  send.addEventListener('click', () => clicks++);
  assert.match((await action('send', config, {token})).error, /未点击发送/);
  assert.equal((await action('fill', config, {token, prompt: `核验 ${token}`})).filled, true);
  const image = document.querySelector('img');
  image.remove();
  assert.match((await action('send', config, {token})).error, /未点击发送/);
  assert.equal(clicks, 0);
  document.querySelector('main').append(image);
  assert.equal((await action('send', config, {token})).clicked, true);
  assert.equal(clicks, 1);
  assert.equal((await action('reply', config, {token})).text, `END_${token}`);
});
