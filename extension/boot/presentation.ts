const panel = document.querySelector('main');
const status = document.querySelector('[role=status]');
const log = document.querySelector('#log');
const bar = document.querySelector('progress');
const percent = document.querySelector('strong');
const reset = document.querySelector<HTMLButtonElement>('#reset');
const start = document.querySelector<HTMLButtonElement>('#start');
const file = document.querySelector('input');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function progress(n: number, text: string, error = false) {
  bar.value = n;
  percent.textContent = n + '%';
  status.textContent = text;
  if (log.lastChild?.textContent !== text) {
    const row = document.createElement('div');
    row.textContent = text;
    if (error) row.className = 'error';
    log.append(row);
    log.scrollTop = log.scrollHeight;
  }
}
function initial() {
  log.replaceChildren();
  progress(0, 'WebKernel 已启动');
}

function demo() {
  let generation = 0;
  reset.onclick = () => {
    generation++;
    initial();
    start.disabled = false;
  };
  start.onclick = async () => {
    const current = ++generation;
    initial();
    start.disabled = true;
    for (const [n, label] of [
      [8, '正在检查系统发行通道'],
      [18, '正在下载 WebOS'],
      [38, '正在下载 WebOS'],
      [58, '正在下载 WebOS'],
      [68, '正在验证系统签名与完整性'],
      [78, '正在写入系统槽 A'],
      [88, '正在启动系统服务'],
      [96, '正在加载桌面'],
      [100, 'WebOS 已就绪'],
    ] as const) {
      await wait(650);
      if (current !== generation) return;
      progress(n, label);
    }
    start.disabled = false;
  };
}

export { panel, reset, start, file, bar, wait, progress, initial, demo };
