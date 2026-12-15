// 仅注入随扩展发布的固定 DOM 操作。选择器、页面条件与流程由已验证的系统驱动提供。
export function interact(origin: string, action: string, input: any) {
  if (location.origin !== origin || location.href !== input.url) throw new Error('目标页面已改变。');
  function all(root: ParentNode, selector: string) {
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width && box.height && getComputedStyle(node).visibility !== 'hidden';
    });
  }
  const text = (node: any) => node?.innerText || node?.textContent || '';
  const label = (node: HTMLElement) =>
    [node.getAttribute('aria-label'), node.title, node.dataset.testid, text(node)].join(' ');
  const body = document.body.innerText;
  const guards = input.guards.map((selector: string) =>
    all(document, selector)
      .slice(0, 100)
      .map((node) => [text(node).slice(0, 4096), node.className]),
  );
  const snapshot = { url: location.href, body: body.slice(-150000), head: body.slice(0, 1200), guards };
  if (action === 'read' && input.rows) {
    const { rows, fields } = input;
    const records = all(document, rows)
      .slice(0, 100)
      .map((row) =>
        fields.map((selector: string) => {
          const node = row.querySelector<HTMLElement>(selector);
          if (!node) return null;
          if (node instanceof HTMLImageElement)
            return {
              url: node.currentSrc || node.src,
              width: node.naturalWidth,
              height: node.naturalHeight,
              complete: node.complete,
            };
          return {
            text: text(node).slice(0, 512),
            url: node instanceof HTMLAnchorElement ? node.href : undefined,
          };
        }),
      );
    return { ...snapshot, records };
  }
  const f = input.form;
  const editor: any = all(document, f.editor)[0];
  const draft = editor?.value ?? text(editor);
  if (action === 'read' && input.readText) {
    const regions = all(document, f.reply)
      .map(text)
      .filter((value) => value.includes(input.readText));
    return { ...snapshot, draft, content: regions.join('\n').slice(-150000) };
  }
  if (!editor) return { ...snapshot, missing: 'editor' };
  let root = f.composer ? editor.closest(f.composer) : null;
  const button: any = all(document, f.send).find((el) => !el.closest(f.exclude) && (!root || root.contains(el)));
  if (!button) return { ...snapshot, missing: 'button' };
  if (!root) {
    let parent = editor.parentElement;
    for (let i = 0; parent && i < 9; i++, parent = parent.parentElement)
      if (parent.contains(button)) {
        root = parent;
        break;
      }
  }
  if (!root) return { ...snapshot, missing: 'form' };
  const matches = (value: string, terms: string[]) => terms.some((t) => value.toLowerCase().includes(t));
  const controls = all(root, f.controls);
  const count = f.attachments
    ? all(root, f.attachments).length
    : controls.filter((el) => matches(label(el), f.removeLabels)).length ||
      all(root, 'img').filter((el: HTMLImageElement) => {
        const r = el.getBoundingClientRect();
        return el.complete && el.naturalWidth && r.width >= f.minSize && r.height >= f.minSize;
      }).length;
  const busy = !!all(root, f.busySelector).length || matches(text(root), f.busyLabels);
  const enabled =
    !button.disabled &&
    button.getAttribute('aria-disabled') !== 'true' &&
    !String(button.className).includes('disabled');
  const candidates = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]')).filter(
    (el) => el.multiple && !el.disabled && (!el.accept || /image|\*/i.test(el.accept)),
  );
  const file = candidates.find((el) => root.contains(el)) || candidates[0];
  const state = { ...snapshot, draft, count, busy, enabled, file: !!file };
  if (action === 'read') return state;
  if (
    busy ||
    Object.entries(state).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(input.expected?.[key]))
  ) {
    return { error: '页面状态已变化，操作已取消。' };
  }
  if (action === 'attach' && !draft.trim() && !count && !file) {
    const control = controls.find((el) => matches(label(el), f.attachLabels));
    if (!control) throw new Error('未找到附件控件。');
    control.click();
  } else if (action === 'upload' && !draft.trim() && !count && file) {
    const transfer = new DataTransfer();
    for (const item of input.files) {
      const bytes = Uint8Array.from(atob(item.base64), (ch) => ch.charCodeAt(0));
      transfer.items.add(new File([bytes], item.name, { type: item.type }));
    }
    file.files = transfer.files;
    file.dispatchEvent(new Event('input', { bubbles: true }));
    file.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (action === 'fill' && !draft.trim() && count === input.required) {
    editor.focus();
    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value').set.call(editor, input.value);
    } else editor.textContent = input.value;
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: input.value }));
    if ((editor.value ?? text(editor)).trim() !== input.value.trim()) throw new Error('内容写入失败。');
  } else if (
    action === 'send' &&
    enabled &&
    draft.trim() &&
    draft.trim() === input.value.trim() &&
    count === input.required &&
    root.contains(button)
  ) {
    button.click();
  } else throw new Error('操作前检查失败。');
  return { ok: true };
}
