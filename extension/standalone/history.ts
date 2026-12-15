import { download } from './files';

type RecordItem = { id: string; version: string; recordId?: string; result?: string; batch?: { total: number; results: { title: string; rows: string[] }[] } };
type History = { records: RecordItem[]; last: string[] };
const storageKey = 'kernel:history:v1';
const key = (item: RecordItem) => item.id + '@' + item.version + (item.recordId ? ' · ' + item.recordId : '');
const invalid = () => { throw new Error('导入文件格式无效。'); };

// 只提取用户可见的输出，不导入授权、偏好、包内容、任务状态和任何可执行数据。
function sameRecord(left: RecordItem, right: RecordItem) {
  if (left.result !== right.result || left.batch?.total !== right.batch?.total) return false;
  const a = left.batch?.results ?? [], b = right.batch?.results ?? [];
  return a.length === b.length && a.every((value, i) =>
    value.title === b[i].title && JSON.stringify(value.rows) === JSON.stringify(b[i].rows));
}

export function previewHistory(raw: unknown, before: RecordItem[]) {
  if (!Array.isArray(raw) || raw.length > 256 || !raw.length) return invalid();
  const seen = new Map(before.map(item => [key(item), item]));
  const added: RecordItem[] = [];
  let conflicts = 0, duplicate = 0;
  for (const item of raw) {
    if (typeof item?.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(item.id)
      || typeof item.version !== 'string' || !/^(?:legacy|\d{1,6}\.\d{1,6}\.\d{1,6})$/.test(item.version)) return invalid();
    const record: RecordItem = { id: item.id, version: item.version };
    if (item.recordId !== undefined) {
      if (typeof item.recordId !== 'string' || !/^[\w-]{1,100}$/.test(item.recordId)) return invalid();
      record.recordId = item.recordId;
    }
    if (item.result !== undefined) {
      if (typeof item.result !== 'string' || item.result.length > 24000) return invalid();
      record.result = item.result;
    }
    if (item.batch !== undefined) {
      const { total, results } = item.batch ?? {};
      if (!Number.isInteger(total) || total < 1 || total > 16 || !Array.isArray(results) || results.length > total) return invalid();
      record.batch = { total, results: results.map(value => {
        if (typeof value?.title !== 'string' || value.title.length > 120 || !Array.isArray(value.rows)
          || value.rows.length > 20 || value.rows.some((row: unknown) => typeof row !== 'string' || row.length > 200)) return invalid();
        return { title: value.title, rows: value.rows };
      }) };
    }
    if (!record.batch && record.result === undefined) continue;
    const previous = seen.get(key(record));
    if (!previous) { added.push(record); seen.set(key(record), record); }
    else if (sameRecord(previous, record)) duplicate++;
    else conflicts++;
  }
  return { added, conflicts, duplicate };
}

export function historyActions(report: (text: string) => void) {
  const input = document.querySelector<HTMLInputElement>('#archive')!;
  const summary = document.getElementById('preview')!;
  const apply = document.querySelector<HTMLButtonElement>('#import')!;
  const undo = document.querySelector<HTMLButtonElement>('#undo')!;
  const output = document.getElementById('history')!;
  async function state(): Promise<History> {
    return (await chrome.storage.local.get(storageKey))[storageKey] as History ?? { records: [], last: [] };
  }
  const update = (action: (value: History) => Promise<void>) =>
    navigator.locks.request(storageKey, async () => {
      const value = await state();
      await action(value);
    }).catch(error => report(error instanceof Error ? error.message : '历史记录操作失败。'));
  let revision = 0;
  input.onchange = async () => {
    const file = input.files?.[0];
    const id = ++revision;
    apply.disabled = true;
    summary.textContent = '';
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('导入文件超过 1 MiB。');
      const data = JSON.parse(await file.text());
      const { records } = await state();
      const { added, conflicts, duplicate } = previewHistory(data, records);
      const sources = [...new Set(data.map((item: RecordItem) => item.id + '@' + item.version))];
      if (revision !== id) return;
      summary.textContent = [file.name + ' · 本地历史 v1', '新增 ' + added.length + '，重复 ' + duplicate
        + '，冲突 ' + conflicts + '（跳过）', ...sources].join('\n');
      apply.disabled = !added.length;
      apply.onclick = () => update(async value => {
        if (revision !== id || JSON.stringify(value.records) !== JSON.stringify(records)) throw new Error('预览已失效，请重新选择。');
        await chrome.storage.local.set({ [storageKey]: { records: records.concat(added), last: added.map(key) } });
        apply.disabled = true;
        input.value = '';
        summary.textContent = '已导入 ' + added.length + ' 条只读记录。';
      });
    } catch (error) { if (id === revision) report(error instanceof Error ? error.message : '无法读取文件。'); }
  };
  undo.onclick = () => update(async value => {
    if (!value.last.length) { report('没有可撤销的导入。'); return; }
    if (!confirm('撤销上次导入的 ' + value.last.length + ' 条记录？')) return;
    await chrome.storage.local.set({ [storageKey]: { records: value.records.filter(item => !value.last.includes(key(item))), last: [] } });
    report('已撤销上次导入。');
  });
  document.getElementById('download-history')!.onclick = () => update(async value => {
    download('kernel-history.json', JSON.stringify(value.records), 'application/json');
  });
  function display(value: History) {
    undo.disabled = !value.last.length;
    output.textContent = value.records.map(item => [key(item), item.result,
      ...item.batch?.results.flatMap(result => [result.title, ...result.rows]) ?? []].filter(Boolean).join('\n')).join('\n\n');
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[storageKey]) display(changes[storageKey].newValue as History ?? { records: [], last: [] });
  });
  void update(async value => display(value));
}
