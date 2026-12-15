import { disk, installed, update, stage, limit, type Disk, type Slot } from './image';
import { desktop } from './desktop';
import { invoke } from '../kernel/workspace-ipc';

import { panel, reset, start, file, bar, wait, progress, initial, demo } from './presentation';

async function activate(state: Disk) {
  const candidates = [...new Set([state.pending, state.active, 'A', 'B'].filter(Boolean))] as Slot[];
  for (const slot of candidates) {
    if (!state.slots[slot]) continue;
    const previous = state.active;
    const trial = state.pending === slot;
    let view: ReturnType<typeof desktop>;
    try {
      const image = await installed(state, slot);
      progress(84, '正在启动 WebOS v' + image.meta.version + ' · ' + slot);
      view = desktop(image);
      await view.ready;
      state.active = slot;
      delete state.pending;
      await disk.save(state);
      progress(94, '正在启动系统服务');
      await invoke('kernel.dispatch', { digest: image.meta.sha256 });
      progress(100, 'WebOS 已就绪');
      await wait(300);
      panel.hidden = true;
      view.iframe.hidden = false;
      document.title = 'WebOS';
      return true;
    } catch (error) {
      view?.close();
      progress(78, '系统槽 ' + slot + ' 启动失败，' + error.message, true);
      state.active = previous;
      // 只有首次试启动失败才丢弃候选镜像。离屏文档暂时不可用时保留已验证的系统槽。
      if (trial) {
        state.failed = state.fence;
        delete state.slots[slot];
      }
      delete state.pending;
      await disk.save(state);
    }
  }
  return false;
}

const lock = <T>(fn: () => Promise<T>) => navigator.locks.request('webkernel-install', fn);
async function boot(manual?: File) {
  initial();
  reset.disabled = start.disabled = true;
  let checked = false;
  let mountedDigest: string | undefined;
  try {
    await lock(async () => {
      const state = await disk.load();
      if (manual) {
        if (manual.size > limit) throw new Error('镜像超过 16 MiB。');
        progress(60, '正在验证本地镜像');
        await stage(state, await manual.text());
        await disk.save(state);
      }
      if (!(await activate(state))) {
        if (manual) throw new Error('本地系统启动失败。');
        await update(state, progress);
        checked = true;
        if (!(await activate(state))) throw new Error('请安装有效的签名系统镜像。');
      }
      mountedDigest = (await installed(state)).meta.sha256;
    });
    if (checked) return;
    void lock(async () => {
      const state = await disk.load();
      try {
        await update(state);
      } finally {
        const current = await installed(state).catch(() => null);
        if (state.pending || !current || current.meta.sha256 !== mountedDigest) location.reload();
      }
    }).catch((error) => console.warn('系统更新检查失败', error));
  } catch (error) {
    progress(bar.value, error.message, true);
    reset.disabled = start.disabled = false;
  }
}

initial();
if (location.hash === '#demo' || location.protocol === 'file:') demo();
else {
  reset.textContent = '重新启动';
  start.textContent = '选择本地 PAT';
  reset.onclick = () => void boot();
  start.onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files[0];
    file.value = '';
    if (selected) void boot(selected);
  };
  if (location.hash !== '#recovery') void boot();
  else progress(0, '恢复模式 · 可重新启动或安装本地签名镜像');
}
