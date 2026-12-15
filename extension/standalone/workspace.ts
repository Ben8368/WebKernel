import { historyActions } from './history';
import { fileActions } from './files';
import { InstanceManager } from '../kernel/instances';
import { appDirectory, authorizeLaunch, installApp, installedApps, prepareApp, refreshCatalog, saveBatch,
  setAppState, appStorageKey, type InstalledSnapshot } from '../app-catalog/manager';
import { canBatch, runTextWorkflow, type TextCheckpoint } from '../kernel/text-workflow';
import type { Catalog, Entry } from '../app-catalog/protocol';
import { runSandboxApp } from '../app-catalog/sandbox';
import { capabilityLabels } from '../kernel/capabilities';
import { preferenceKey } from '../kernel/registry';
import { capabilityMatrix } from '../hal/matrix';
import { invoke } from '../kernel/workspace-ipc';
import type { powerStatus } from '../kernel/power';

const element = (id: string) => document.getElementById(id)!;
const notice = element('notice');
const dialog = document.querySelector('dialog')!;
const runs = new InstanceManager();
const outputs = new Map<string, string>();
type Renderer = (id: string, container: HTMLElement, signal: AbortSignal) => Promise<() => void>;
let mountWorkflow: Renderer | undefined;
export function registerWorkflowRenderer(renderer: Renderer) { mountWorkflow = renderer; }

async function openWorkflow(entry: Entry) {
  if (!mountWorkflow || runs.has(entry.id)) return;
  const instance = runs.start(entry.id);
  try {
    const launch = await authorizeLaunch(entry.id);
    instance.signal.throwIfAborted();
    if (launch.executable.runtime !== 'workflow' || launch.app.entry.manifestSha256 !== entry.manifestSha256
      || !catalog || launch.catalogDigest !== catalog.digest) throw new Error('工作流已改变，请刷新目录。');
    const panel = document.createElement('article');
    panel.className = 'workflow';
    const heading = document.createElement('h2');
    heading.textContent = entry.title;
    const content = document.createElement('div');
    panel.append(heading);
    action(panel, '关闭窗口', async () => { instance.stop(); await render(); });
    panel.append(content);
    element('apps').before(panel);
    instance.defer(() => panel.remove());
    instance.defer(await mountWorkflow(entry.id, content, instance.signal));
    panel.querySelector('button')?.focus();
    await render();
  } catch (error) {
    instance.finish('failed');
    await render();
    throw error;
  }
}
let catalog: Catalog | undefined;
let busy = false;
let expiry: ReturnType<typeof setTimeout>;
let revision = 0;

function message(error: unknown) { return error instanceof Error ? error.message : '操作失败。'; }

function action(card: HTMLElement, label: string, work: () => Promise<void>) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = () => { void work().catch(error => { notice.textContent = message(error); }); };
  card.append(button);
}

async function install(entry: Entry) {
  if (busy) return;
  busy = true;
  try {
    const candidate = await prepareApp(entry);
    element('name').textContent = entry.title + ' · ' + entry.version;
    element('permissions').textContent = candidate.capabilities.map(name => capabilityLabels[name]).join('、') || '无需额外能力';
    dialog.returnValue = '';
    await new Promise<void>(resolve => {
      dialog.addEventListener('close', () => resolve(), { once: true });
      dialog.showModal();
    });
    if (dialog.returnValue !== 'accept') return;
    await installApp(candidate, candidate.capabilities);
    notice.textContent = '应用已安装。';
    await render();
  } finally { busy = false; }
}

function withBatchLock(id: string, work: () => Promise<void>) {
  return navigator.locks.request('kernel:batch:' + id, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('另一个窗口正在处理此应用的分组任务。');
    await work();
  });
}

async function launch(entry: Entry, input?: string, batch?: { previous?: TextCheckpoint }) {
  const { id, manifestSha256 } = entry;
  if (runs.has(id)) return;
  const instance = runs.start(id, undefined, !!batch);
  outputs.delete(manifestSha256);
  try {
    await render();
    const { signal } = instance;
    const catalogDigest = catalog?.digest;
    let expires: number;
    async function execute(text: string) {
      await instance.checkpoint();
      signal.throwIfAborted();
      const launch = await authorizeLaunch(id);
      signal.throwIfAborted();
      if (launch.app.entry.manifestSha256 !== manifestSha256 || launch.executable.runtime !== 'javascript'
        || !catalogDigest || launch.catalogDigest !== catalogDigest || batch && !canBatch(launch.capabilities)) {
        throw new Error('入口已改变，请刷新目录。');
      }
      expires = launch.expires;
      return runSandboxApp({ ...launch, input: text }, signal);
    }
    if (batch) {
      await withBatchLock(id, async () => {
        const current = (await installedApps()).apps.find(app => app.entry.id === id)?.batch;
        if (current?.inputSha256 !== batch.previous?.inputSha256 || current?.results.length !== batch.previous?.results.length) {
          throw new Error('分组进度已改变，请重新确认。');
        }
        await runTextWorkflow(input, manifestSha256, current, signal, execute,
          next => invoke<void>('workflow.checkpoint', { id, batch: next, catalogDigest, expires }));
      });
    } else {
      const result = await execute(input);
      signal.throwIfAborted();
      outputs.set(manifestSha256, [result.title, ...result.rows].join('\n'));
    }
    instance.finish('completed');
  } catch (error) {
    instance.finish('failed');
    throw error;
  } finally {
    await render();
  }
}

async function render() {
  const current = ++revision;
  const state = await installedApps();
  if (current !== revision) return;
  for (const digest of outputs.keys()) {
    if (!state.apps.some(app => app.entry.manifestSha256 === digest && app.enabled) || state.revoked.includes(digest)) outputs.delete(digest);
  }
  const available = new Map<string, Entry>();
  if (catalog?.workspace && catalog.sequence === state.sequence && catalog.digest === state.digest && catalog.expires > Date.now()) {
    for (const id of catalog.workspace.apps) available.set(id, catalog.apps.find(item => item.id === id)!);
  }
  // 更新其他应用状态时，保留同一已签名版本尚未提交的输入。
  const drafts = new Map(Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[data-digest]'),
    node => [node.dataset.digest, node.value] as const));
  const selected = new Set(Array.from(document.querySelectorAll<HTMLInputElement>('input[data-option]:checked'), node => node.dataset.option));
  const active = document.activeElement as HTMLElement | null;
  const owner = active?.closest('article')?.id;
  const selection = active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] : undefined;
  const cards = document.createDocumentFragment();
  const local = new Map(state.apps.map(item => [item.entry.id, item]));
  for (const id of new Set([...available.keys(), ...local.keys()])) {
    const installed = local.get(id);
    const offer = available.get(id);
    const entry = offer ?? installed!.entry;
    const card = document.createElement('article');
    card.id = 'app-' + id;
    const heading = document.createElement('h2');
    heading.id = 'name-' + id;
    card.setAttribute('aria-labelledby', heading.id);
    heading.textContent = entry.title;
    const description = document.createElement('p');
    description.textContent = entry.description;
    card.append(heading, description);
    const reason = offer && appDirectory.incompatibility(offer);
    if (reason) {
      const explanation = document.createElement('p');
      explanation.textContent = reason;
      card.append(explanation);
    } else if (offer && offer.manifestSha256 !== installed?.entry.manifestSha256) {
      action(card, (installed ? '更新至 ' : '安装 ') + offer.version, () => install(offer));
    }
    if (installed) {
      const digest = installed.entry.manifestSha256;
      const revoked = state.revoked.includes(digest);
      const status = document.createElement('p');
      status.textContent = installed.entry.version + ' · ' + (revoked ? '已撤销' : installed.enabled ? '已启用' : '已停用');
      card.append(status);
      const running = runs.has(id);
      const batch = installed.batch;
      const instance = runs.get(id);
      if (instance) {
        action(card, entry.requirements?.runtime === 'workflow' ? '关闭窗口' : '停止', async () => {
          instance.stop();
          await render();
        });
        if (instance.suspendable) {
          const paused = instance.state === 'suspended';
          action(card, paused ? '继续处理' : '本组后暂停', async () => {
            if (paused) instance.resume();
            else instance.suspend();
            await render();
          });
        }
      }
      if (installed.enabled && !revoked && !reason && offer?.manifestSha256 === digest) {
        let input: HTMLTextAreaElement | undefined;
        const options = new Map<string, HTMLInputElement>();
        function readInput() {
          if (!input) return;
          let lines = input.value.split('\n');
          if (options.get('trim')?.checked) lines = lines.map(line => line.trim());
          if (options.get('unique')?.checked) {
            const seen = new Set<string>();
            lines = lines.filter(line => {
              if (!line.trim()) { seen.clear(); return true; }
              if (seen.has(line)) return false;
              seen.add(line);
              return true;
            });
          }
          return lines.join('\n');
        }
        if (installed.grants.includes('input.text')) {
          input = document.createElement('textarea');
          input.dataset.digest = digest;
          input.value = drafts.get(digest) ?? '';
          input.maxLength = 32768;
          input.readOnly = running;
          input.rows = offer.view?.rows ?? 5;
          input.placeholder = offer.view?.placeholder ?? '本次运行的文本';
          input.setAttribute('aria-label', '本次运行的文本');
          card.append(input);
          for (const name of offer.controls ?? []) {
            const option = document.createElement('input');
            option.type = 'checkbox';
            option.dataset.option = digest + '-' + name;
            option.checked = selected.has(option.dataset.option);
            option.disabled = running;
            options.set(name, option);
            const label = document.createElement('label');
            label.append(option, name === 'trim' ? '去掉行首尾空白' : '分组内去重');
            card.append(label);
          }
        }
        if (!running && offer.requirements?.runtime === 'workflow') {
          action(card, '打开', () => openWorkflow(offer));
        } else if (!running && offer.requirements?.runtime !== 'site-adapter') {
          action(card, '运行', () => launch(installed.entry, readInput()));
        }
        if (input && canBatch(installed.grants) && !running && (!batch || batch.results.length < batch.total)) {
          const hint = document.createElement('p');
          hint.textContent = batch ? '请重新输入相同的分组文本，从下一组继续。'
            : '用空行分隔，最多 16 组。分组运行会在本机保存进度和各组结果，结果可能包含输入内容。';
          card.append(hint);
          action(card, '后台处理', async () => {
            notice.textContent = '后台正在处理分组。';
            await invoke('workflow.run', { id, digest, input: readInput(), catalogDigest: catalog?.digest,
              completed: batch?.results.length ?? 0 });
            notice.textContent = '后台分组已完成。';
          });
          action(card, batch ? '继续分组运行' : '分组运行', () => launch(installed.entry, readInput(), { previous: batch }));
        }
      }
      if (!running && installed.grants.includes('vfs.app')) {
        card.append(fileActions(id, async () => {
          const latest = await installedApps();
          return !runs.has(id) && !latest.revoked.includes(digest) && latest.apps.some(app =>
            app.entry.manifestSha256 === digest && app.enabled && app.grants.includes('vfs.app'));
        }, text => { notice.textContent = text; }));
      }
      if (batch) {
        const progress = document.createElement('p');
        progress.textContent = `分组进度 · ${batch.results.length}/${batch.total}`;
        card.append(progress);
        if (!running) action(card, '清除分组记录', () => withBatchLock(id, () => saveBatch(installed.entry, batch.results.length)));
        if (installed.enabled && !revoked) {
          const report = document.createElement('output');
          report.textContent = batch.results.map(({ title, rows }, i) => [`第 ${i + 1} 组 · ${title}`, ...rows].join('\n')).join('\n\n');
          card.append(report);
        }
      }
      if (installed.enabled || (offer && !revoked)) {
        action(card, installed.enabled ? '停用' : '启用', () => setAppState(id, installed.enabled ? 'disable' : 'enable'));
      }
      action(card, '卸载', () => setAppState(id, 'remove'));
      if (installed.enabled && !revoked && outputs.has(digest)) {
        const output = document.createElement('output');
        output.textContent = outputs.get(digest)!;
        card.append(output);
      }
    }
    cards.append(card);
  }
  element('apps').replaceChildren(cards);
  if (owner && active) {
    const card = document.getElementById(owner);
    const next = Array.from(card?.querySelectorAll<HTMLElement>('textarea,button,input,select,summary') ?? []).find(node =>
      node.tagName === active.tagName && node.dataset.option === active.dataset.option && node.textContent === active.textContent);
    const focus = next ?? card?.querySelector<HTMLElement>('textarea,button') ?? element('refresh');
    focus.focus({ preventScroll: true });
    if (selection && focus instanceof HTMLTextAreaElement) focus.setSelectionRange(selection[0], selection[1]);
  }
}

async function refresh() {
  const button = element('refresh') as HTMLButtonElement;
  button.disabled = true;
  clearTimeout(expiry);
  notice.textContent = '正在验证签名…';
  try {
    const next = await refreshCatalog();
    if (!next.workspace) throw new Error('签名目录尚未提供独立工作台。');
    catalog = next;
    element('title').textContent = next.workspace.title;
    notice.textContent = '已验证目录 · 序号 ' + next.sequence;
    expiry = setTimeout(() => void refresh().catch(fail), Math.min(next.expires - Date.now(), 2147483647));
  } catch (error) {
    catalog = undefined;
    element('title').textContent = '应用运行环境';
    notice.textContent = message(error) + ' 可导出本地数据或停用应用。';
  } finally { button.disabled = false; }
  await render();
}

async function exportData() {
  const { apps } = await installedApps();
  const records = await Promise.all(apps.map(async ({ entry, enabled, grants, batch }) => {
    const key = preferenceKey(entry.id);
    return { id: entry.id, version: entry.version, enabled, grants, preference: (await chrome.storage.local.get(key))[key] ?? null,
      result: outputs.get(entry.manifestSha256), batch: batch && { total: batch.total, results: batch.results } };
  }));
  const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.download = 'kernel-data.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

historyActions(text => { notice.textContent = text; });
element('version').textContent = 'v' + chrome.runtime.getManifest().version + ' · Kernel API 1';
const fail = (error: unknown) => { notice.textContent = message(error); };
element('refresh').onclick = () => { void refresh().catch(fail); };
element('export').onclick = () => { void exportData().catch(fail); };
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !Object.hasOwn(changes, appStorageKey)) return;
  const state = changes[appStorageKey].newValue as InstalledSnapshot | undefined;
  for (const [id, run] of runs.active()) {
    const app = state?.apps.find(item => item.entry.id === id);
    if (!app?.enabled || state.digest !== catalog?.digest || state.revoked.includes(app.entry.manifestSha256)
      || !catalog?.apps.some(item => item.id === id && item.manifestSha256 === app.entry.manifestSha256)) run.stop();
  }
  void render().catch(fail);
});
window.addEventListener('pagehide', () => { runs.stopAll(); });
void invoke<ReturnType<typeof powerStatus>>('kernel.status').then(status => {
  element('diagnostics').textContent = '内核已就绪 · 当前进程启动于 ' + new Date(status.startedAt).toLocaleString();
}).catch(fail);
function renderCapabilities(rows: Awaited<ReturnType<typeof capabilityMatrix>>) {
  const details = document.createElement('details');
  details.id = 'capabilities';
  const previous = document.getElementById('capabilities') as HTMLDetailsElement | null;
  details.open = previous?.open ?? false;
  const summary = document.createElement('summary');
  summary.textContent = '浏览器能力 · ' + rows[0].platform + ' · Chrome ' + rows[0].minimumChrome + '+';
  details.append(summary);
  const table = document.createElement('table');
  const header = table.createTHead().insertRow();
  for (const name of ['接口', '实际可用状态', '调用版本', '权限', '探测', '实现', '适用条件']) {
    const cell = document.createElement('th');
    cell.textContent = name;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const item of rows) {
    const row = body.insertRow();
    const grant = item.declaration === 'absent' ? '未声明' : item.granted ? '已授权' : '未授权';
    row.insertCell().textContent = item.api;
    row.insertCell().textContent = item.availability;
    row.insertCell().textContent = item.since ? 'Chrome ' + item.since + '+' : '未标注';
    row.insertCell().textContent = (item.permission ? item.permission + ' · ' + grant : '无需额外权限')
      + (item.siteAccess ? ' · 另需站点授权' : '');
    row.insertCell().textContent = item.present ? '存在' : '缺失';
    row.insertCell().textContent = { syscall: '系统调用', host: '宿主', planned: '待接入' }[item.status];
    row.insertCell().textContent = item.constraint ?? '按当前平台探测';
  }
  details.append(table);
  if (previous) previous.replaceWith(details);
  else element('diagnostics').after(details);
}
let capabilityRevision = 0;
function refreshCapabilities() {
  const revision = ++capabilityRevision;
  void capabilityMatrix().then(rows => {
    if (revision === capabilityRevision) renderCapabilities(rows);
  }).catch(error => {
    if (revision === capabilityRevision) fail(error);
  });
}
chrome.permissions.onAdded.addListener(refreshCapabilities);
chrome.permissions.onRemoved.addListener(refreshCapabilities);
refreshCapabilities();
void render().catch(fail);
void refresh().catch(fail);
