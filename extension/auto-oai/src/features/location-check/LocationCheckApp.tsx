import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useVisibilityPolling } from 'auto-oai-src/shared/hooks/useVisibilityPolling';
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore';
import { appStorageKey, installedApps, type InstalledSnapshot } from '../../../../app-catalog/manager';
import { getLocationWorkflow } from '../../../../location-check/application';
import { locationAppId } from '../../../../location-check/definition';
import { conversationUrl, defaults, selectors, siteOrigins, visionOrigin, type Command, type Job, type QueueView, type Settings } from '../../../../location-check/state';
import { AI_URL, exportCSV, parseCSV, placesFromRows, readUtf8File, statuses } from '../../../../lib/workflow-data';
import { readXlsx } from '../../../../lib/xlsx';

const phases = {
  search: '查找小红书封面', images: '读取封面', uploading: '检查豆包附件',
  prepared: '等待授权检查', sending: '记录发送状态', reply: '读取豆包回复',
};
const selectorLabels = { card: '小红书笔记卡片', cover: '小红书封面', editor: '豆包输入框', send: '豆包发送按钮', composer: '豆包输入区（可选）', attachments: '豆包附件预览（可选）', reply: '豆包回复区域' };

async function send(command: Command): Promise<QueueView> {
  const response = await chrome.runtime.sendMessage({ type: 'location-check', command });
  if (!response?.queue) throw new Error(response?.error || '无法连接地点核验后台。');
  return response.queue;
}

async function authorize(origins: string[]) {
  if (!await chrome.permissions.request({ origins })) throw new Error('所需网站没有获得访问授权。');
}

function downloadResults(jobs: Job[]) {
  const url = URL.createObjectURL(new Blob([exportCSV(jobs)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `地点核验_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function SettingsForm({ settings, disabled, update }: { settings: Settings; disabled: boolean; update: (settings: Settings) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = { ...settings, delay: Number(data.get('delay')), timeout: Number(data.get('timeout')) };
    for (const key of Object.keys(selectors) as (keyof typeof selectors)[]) {
      const value = String(data.get(key)).trim();
      if (value) {
        try { document.querySelector(value); }
        catch { const input = event.currentTarget.elements.namedItem(key) as HTMLInputElement; input.setCustomValidity('请输入有效的 CSS 选择器'); input.reportValidity(); return; }
      }
      next[key] = value;
    }
    update(next);
  }
  return <details className="location-settings">
    <summary>核验设置</summary>
    <form key={JSON.stringify(settings)} onSubmit={submit}>
      <label>地点间隔（秒） <input name="delay" type="number" min="8" max="300" required defaultValue={settings.delay} /></label>
      <label>回复超时（秒） <input name="timeout" type="number" min="60" max="600" required defaultValue={settings.timeout} /></label>
      {(Object.keys(selectors) as (keyof typeof selectors)[]).map(key => (
        <label key={key}>{selectorLabels[key]} <input name={key} defaultValue={settings[key]} required={Boolean(defaults[key])}
          maxLength={1000} onChange={event => event.currentTarget.setCustomValidity('')} /></label>
      ))}
      <div className="location-actions">
        <button type="submit" disabled={disabled}>保存设置</button>
        <button type="button" disabled={disabled} onClick={() => update(defaults)}>恢复默认设置</button>
      </div>
    </form>
  </details>;
}

export default function LocationCheckApp() {
  const openWindow = useWindowStore(state => state.openWindow);
  const [queue, setQueue] = useState<QueueView>();
  const [application, setApplication] = useState<Awaited<ReturnType<typeof getLocationWorkflow>>>();
  const [appError, setAppError] = useState('');
  const [places, setPlaces] = useState('');
  const [consent, setConsent] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const inFlight = useRef(false);
  const busy = Boolean(queue?.active || queue?.jobs.some(job => job.status === 'running'));
  const canEdit = Boolean(queue && !busy && !working);

  useEffect(() => {
    let revision = 0;
    function scope(snapshot?: InstalledSnapshot) {
      const app = snapshot?.apps.find(item => item.entry.id === locationAppId);
      return JSON.stringify([app?.entry.manifestSha256, app?.enabled, app?.grants,
        app && snapshot.revoked.includes(app.entry.manifestSha256)]);
    }
    async function refresh() {
      const current = ++revision;
      setApplication(undefined);
      setConsent(false);
      setAppError('');
      try {
        const { apps } = await installedApps();
        if (!apps.some(item => item.entry.id === locationAppId && item.enabled)) {
          throw new Error('请在应用中心安装并启用地点核验。');
        }
        const verified = await getLocationWorkflow();
        if (current === revision) setApplication(verified);
      } catch (failure) {
        if (current === revision) setAppError(failure.message);
      }
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      const value = changes[appStorageKey];
      if (area === 'local' && value
        && scope(value.oldValue as InstalledSnapshot | undefined) !== scope(value.newValue as InstalledSnapshot | undefined)) void refresh();
    }
    chrome.storage.onChanged.addListener(changed);
    void refresh();
    return () => { revision++; chrome.storage.onChanged.removeListener(changed); };
  }, []);

  useVisibilityPolling(async signal => {
    if (inFlight.current) return;
    const revision = request.current;
    try {
      const snapshot = await send({ type: 'read' });
      if (!signal.aborted && revision === request.current) setQueue(snapshot);
    } catch (failure) {
      if (!signal.aborted && revision === request.current) setError(failure.message);
    }
  }, 1500);

  async function act(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    request.current++;
    setWorking(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure.message || String(failure)); }
    finally { inFlight.current = false; setWorking(false); }
  }

  async function apply(command: Command) { setQueue(await send(command)); }

  async function importFile(file: File) {
    if (file.size > 20 * 1024 * 1024) throw new Error('文件超过 20 MB。');
    const extension = file.name.split('.').pop()?.toLowerCase();
    let imported: string[];
    if (extension === 'xlsx') imported = placesFromRows(await readXlsx(file));
    else if (extension === 'csv') imported = placesFromRows(parseCSV(await readUtf8File(file)));
    else if (extension === 'txt') imported = (await readUtf8File(file)).split(/\r?\n/);
    else throw new Error('请选择 XLSX、UTF-8 CSV 或 TXT。');
    await apply({ type: 'add', places: imported });
  }

  const jobs = queue?.jobs ?? [];
  const view = application?.definition.view;
  return <section className="location-check-app" aria-label={view?.title ?? '地点核验任务'}>
    {appError && <p role="status">{appError} <button type="button" onClick={() => openWindow('app-center')}>打开应用中心</button></p>}
    <form onSubmit={event => {
      event.preventDefault();
      void act(async () => { await apply({ type: 'add', places: places.split(/\r?\n/) }); setPlaces(''); });
    }}>
      <label htmlFor="location-check-places">{view?.placesLabel ?? '地点（每行一个）'}</label>
      <textarea id="location-check-places" value={places} onChange={event => setPlaces(event.target.value)} rows={3} disabled={!canEdit} />
      <div className="location-actions">
        <button type="submit" disabled={!canEdit || !places.trim()}>添加地点</button>
        <label className="location-import">导入 XLSX、CSV 或 TXT
          <input type="file" accept=".xlsx,.csv,.txt" disabled={!canEdit} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void act(() => importFile(file));
          }} />
        </label>
      </div>
    </form>
    {view && <label className="location-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} />
      {view.consent}</label>}
    <div className="location-actions">
      {view && <button type="button" className="location-primary" disabled={!canEdit || !consent || !jobs.some(job => job.status === 'pending')}
        onClick={() => void act(async () => { await authorize(siteOrigins); await apply({ type: 'start', consent }); })}>{view.startLabel}</button>}
      <button type="button" disabled={!queue?.active || working} onClick={() => void act(() => apply({ type: 'pause' }))}>暂停任务</button>
      <button type="button" disabled={!canEdit || !jobs.some(job => job.status === 'failed')} onClick={() => void act(() => apply({ type: 'retry' }))}>重排可重试任务</button>
      <button type="button" disabled={!jobs.length} onClick={() => downloadResults(jobs)}>导出 CSV</button>
      <button type="button" disabled={working} onClick={() => void act(async () => {
        await chrome.tabs.create({ url: 'https://www.xiaohongshu.com/explore' });
        await chrome.tabs.create({ url: AI_URL });
      })}>打开网站登录</button>
    </div>
    {error && <p className="location-error" role="alert">{error}</p>}
    <p role="status">{queue ? `${jobs.filter(job => job.status === 'done').length} / ${jobs.length} 已完成${busy ? ' · 后台任务运行中' : ''}` : '正在读取本机任务…'}</p>
    <ul className="location-jobs" aria-label="地点任务列表">
      {jobs.map(job => {
        const address = conversationUrl(job.aiUrl);
        return <li key={job.id}>
          <div className="location-job-header"><strong>{job.place}</strong><span>{statuses[job.status]}{job.application && ` · 应用 ${job.application.version}`}</span></div>
          {job.phase && job.status === 'running' && <p>{phases[job.phase] || job.phase}</p>}
          {job.error && <p className="location-error">{job.error}</p>}
          {job.results.length > 0 && <details><summary>{view?.resultsLabel ?? '核验结果'}（{job.results.length} 张）</summary>
            <ol>{job.results.map(result => <li key={result.index}>图 {result.index} · {result.result}（{result.confidence}）{result.reason && ` · ${result.reason}`}</li>)}</ol>
          </details>}
          <div className="location-actions">
            {address && <a href={address} target="_blank" rel="noreferrer">查看豆包会话</a>}
            {job.status === 'uncertain' && <button type="button" disabled={!canEdit} onClick={() => void act(async () => {
              await authorize([visionOrigin]); await apply({ type: 'recover', id: job.id });
            })}>只读恢复回复</button>}
            {job.status === 'review' && <button type="button" disabled={!canEdit} onClick={() => {
              if (window.confirm('请先核对原豆包会话。重新排队后，下次运行会创建新会话并重新上传。')) {
                void act(() => apply({ type: 'reset-upload', id: job.id }));
              }
            }}>核对后重新排队</button>}
          </div>
        </li>;
      })}
    </ul>
    {queue && <SettingsForm settings={queue.settings} disabled={!canEdit} update={settings => void act(() => apply({ type: 'settings', settings }))} />}
  </section>;
}
