let lane = Promise.resolve();

export function copyDiagnostics(text: string) {
  const operation = lane.then(async () => {
    if (!await chrome.permissions.contains({ permissions: ['clipboardWrite'] })) throw new Error('请先授权写入剪贴板。');
    await ensureOffscreen();
    const id = crypto.randomUUID();
    const result = await chrome.runtime.sendMessage({ target: 'clipboard', id, text });
    if (result?.id !== id || !result.ok) throw new Error('复制失败。');
  });
  lane = operation.catch(() => {});
  return operation;
}

export function ensureOffscreen() {
  return navigator.locks.request('webkernel-offscreen',async () => {
    const url = 'offscreen.html';
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [chrome.runtime.getURL(url)],
    });
    if (!contexts.length) await chrome.offscreen.createDocument({
      url, reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.IFRAME_SCRIPTING], justification: '隔离运行已签名的后台服务及按需复制内核诊断。',
    });
  });
}
