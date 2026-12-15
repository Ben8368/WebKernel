import { authorizeLaunch, installApp, installedApps, prepareApp, refreshCatalog, setAppState, appStorageKey } from '../app-catalog/manager';
import type { Catalog, Entry } from '../app-catalog/protocol';
import { runSandboxApp } from '../app-catalog/sandbox';
import { capabilityLabels } from '../kernel/capabilities';
import { preferenceKey } from '../kernel/registry';
import { invoke } from '../kernel/workspace-ipc';
import type { powerStatus } from '../kernel/power';

const element = (id: string) => document.getElementById(id)!;
const notice = element('notice');
const dialog = document.querySelector('dialog')!;
const runs = new Map<string, AbortController>();
const outputs = new Map<string, string>();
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

async function launch(entry: Entry, input?: string) {
  const { id, manifestSha256 } = entry;
  if (runs.has(id)) return;
  const controller = new AbortController();
  runs.set(id, controller);
  outputs.delete(manifestSha256);
  try {
    await render();
    const launch = await authorizeLaunch(id);
    controller.signal.throwIfAborted();
    if (launch.app.entry.manifestSha256 !== manifestSha256 || launch.executable.runtime !== 'javascript') {
      throw new Error('入口已改变，请刷新目录。');
    }
    const result = await runSandboxApp({ ...launch, input }, controller.signal);
    outputs.set(manifestSha256, [result.title, ...result.rows].join('\n'));
  } finally {
    runs.delete(id);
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
  const cards = document.createDocumentFragment();
  const local = new Map(state.apps.map(item => [item.entry.id, item]));
  for (const id of new Set([...available.keys(), ...local.keys()])) {
    const installed = local.get(id);
    const offer = available.get(id);
    const entry = offer ?? installed!.entry;
    const card = document.createElement('article');
    const heading = document.createElement('h2');
    heading.textContent = entry.title;
    const description = document.createElement('p');
    description.textContent = entry.description;
    card.append(heading, description);
    if (offer && offer.manifestSha256 !== installed?.entry.manifestSha256) {
      action(card, (installed ? '更新至 ' : '安装 ') + offer.version, () => install(offer));
    }
    if (installed) {
      const digest = installed.entry.manifestSha256;
      const revoked = state.revoked.includes(digest);
      const status = document.createElement('p');
      status.textContent = installed.entry.version + ' · ' + (revoked ? '已撤销' : installed.enabled ? '已启用' : '已停用');
      card.append(status);
      if (runs.has(id)) action(card, '停止', async () => runs.get(id)?.abort());
      else if (installed.enabled && !revoked && offer?.manifestSha256 === digest) {
        let input: HTMLTextAreaElement | undefined;
        if (installed.grants.includes('input.text')) {
          input = document.createElement('textarea');
          input.dataset.digest = digest;
          input.value = drafts.get(digest) ?? '';
          input.maxLength = 32768;
          input.rows = 5;
          input.placeholder = '本次运行的文本';
          input.setAttribute('aria-label', input.placeholder);
          card.append(input);
        }
        action(card, '运行', () => launch(installed.entry, input?.value));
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
  const records = await Promise.all(apps.map(async ({ entry, enabled, grants }) => {
    const key = preferenceKey(entry.id);
    return { id: entry.id, version: entry.version, enabled, grants, preference: (await chrome.storage.local.get(key))[key] ?? null,
      result: outputs.get(entry.manifestSha256) };
  }));
  const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.download = 'kernel-data.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

element('version').textContent = 'v' + chrome.runtime.getManifest().version + ' · Kernel API 1';
const fail = (error: unknown) => { notice.textContent = message(error); };
element('refresh').onclick = () => { void refresh().catch(fail); };
element('export').onclick = () => { void exportData().catch(fail); };
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.hasOwn(changes, appStorageKey)) void render().catch(fail);
});
window.addEventListener('pagehide', () => { for (const run of runs.values()) run.abort(); });
void invoke<ReturnType<typeof powerStatus>>('kernel.status').then(status => {
  element('diagnostics').textContent = '内核已就绪 · 当前进程启动于 ' + new Date(status.startedAt).toLocaleString();
}).catch(fail);
void render().catch(fail);
void refresh().catch(fail);
