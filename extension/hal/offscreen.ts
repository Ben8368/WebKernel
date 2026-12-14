let lane = Promise.resolve();

export function copyDiagnostics(text: string) {
  const operation = lane.then(async () => {
    if (!await chrome.permissions.contains({ permissions: ['clipboardWrite'] })) throw new Error('请先授权写入剪贴板。');
    const url = 'offscreen.html';
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [chrome.runtime.getURL(url)],
    });
    if (!contexts.length) await chrome.offscreen.createDocument({
      url, reasons: [chrome.offscreen.Reason.CLIPBOARD], justification: '按用户要求复制内核运行诊断。',
    });
    try {
      const id = crypto.randomUUID();
      const result = await chrome.runtime.sendMessage({ target: 'clipboard', id, text });
      if (result?.id !== id || !result.ok) throw new Error('复制失败。');
    } finally {
      await chrome.offscreen.closeDocument();
    }
  });
  lane = operation.catch(() => {});
  return operation;
}
