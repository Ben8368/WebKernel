export type XhsAdapter = {
  id: 'xhs-adapter';
  origin: 'https://www.xiaohongshu.com';
  card: string;
  cover: string;
};

export type DoubaoAdapter = {
  id: 'doubao-adapter';
  origin: 'https://www.doubao.com';
  editor: string;
  send: string;
  composer: string;
  attachments: string;
  reply: string;
};

export type SiteAdapter = XhsAdapter | DoubaoAdapter;

export const legacyDoubaoAdapter: DoubaoAdapter = {
  id: 'doubao-adapter', origin: 'https://www.doubao.com',
  editor: 'textarea.semi-input-textarea, textarea, [contenteditable="true"][role="textbox"], [contenteditable="true"][data-placeholder]',
  send: "[data-testid='chat_input_send_button'], [data-testid='send_button'], button[aria-label='发送'], button[title='发送'], [role='button'][aria-label='发送'], button[aria-label='Send']",
  composer: '', attachments: '',
  reply: "[data-testid*='assistant'], [data-message-role='assistant'], [data-role='assistant'], [class*='markdown']",
};

function selector(value: unknown, optional = false): value is string {
  return typeof value === 'string' && value.length <= 1000 && (optional || Boolean(value.trim()));
}

export function readSiteAdapter(source: string, id: string): SiteAdapter {
  const value = JSON.parse(source);
  const operations = value?.operations;
  if (value?.schemaVersion !== 1 || typeof value?.site !== 'string') throw new Error('网站适配包格式无效。');
  if (id === 'xhs-adapter' && value.site === 'xhs' && value.origin === 'https://www.xiaohongshu.com'
    && selector(operations?.readSearchCovers?.card) && selector(operations.readSearchCovers.cover)) {
    return { id, origin: value.origin, card: operations.readSearchCovers.card, cover: operations.readSearchCovers.cover };
  }
  if (id === 'doubao-adapter' && value.site === 'doubao' && value.origin === 'https://www.doubao.com'
    && selector(operations?.editor) && selector(operations.send) && selector(operations.composer, true)
    && selector(operations.attachments, true) && selector(operations.reply)) {
    return { id, origin: value.origin, editor: operations.editor, send: operations.send,
      composer: operations.composer, attachments: operations.attachments, reply: operations.reply };
  }
  throw new Error('网站适配包 ID、来源或选择器无效。');
}
