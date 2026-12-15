import { persistentSlot, selectedText } from '../hal/files';

export function download(name: string, text: string, type = 'text/plain') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function fileActions(id: string, current: () => Promise<boolean>, report: (message: string) => void) {
  const panel = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = '应用文件';
  const slot = document.createElement('select');
  slot.setAttribute('aria-label', '持久文件位置');
  for (const mount of ['db', 'opfs']) {
    for (let i = 0; i < 16; i++) slot.add(new Option(mount + '/' + i));
  }
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'text/plain,.txt,.csv,.json';
  picker.setAttribute('aria-label', '选择本机或下载目录中的文本文件');
  panel.append(summary, slot, picker);
  function command(label: string, work: (path: string, file: ReturnType<typeof persistentSlot>) => Promise<void>) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = async () => {
      const path = slot.value;
      button.disabled = true;
      try {
        await work(path, persistentSlot(id, path));
      } catch (error) {
        report(error instanceof Error && error.name === 'QuotaExceededError' ? '存储空间不足。'
          : error instanceof Error && error.name === 'NotFoundError' ? '此位置没有文件。'
          : error instanceof Error ? error.message : '文件操作失败。');
      } finally { button.disabled = false; }
    };
    panel.append(button);
  }
  command('导入文件', async (path, file) => {
    const selected = picker.files?.[0];
    if (!selected) throw new Error('请先选择文本文件。');
    const text = await selectedText(selected);
    if (!panel.isConnected || !confirm('允许 ' + id + ' 读取 ' + selected.name + ' 并覆盖 ' + path + '？')) return;
    if (!await file.write(text, async () => await current() && panel.isConnected)) throw new Error('应用授权已失效。');
    picker.value = '';
    report('已导入 ' + path);
  });
  command('下载文本', async (path, file) => {
    const text = await file.read();
    if (panel.isConnected) download(id + '-' + path.replace('/', '-') + '.txt', text);
  });
  command('删除文件', async (path, file) => {
    if (!confirm('永久删除 ' + id + ' 的 ' + path + '？')) return;
    await file.remove();
    report('已删除 ' + path);
  });
  return panel;
}
