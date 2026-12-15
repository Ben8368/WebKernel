import '../boot/offscreen';
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('background.js')
    || message?.target !== 'clipboard' || typeof message.text !== 'string' || message.text.length > 4096) return false;
  const field = document.querySelector('textarea')!;
  field.value = message.text;
  field.select();
  respond({ id: message.id, ok: document.execCommand('copy') });
  field.value = '';
  return false;
});
