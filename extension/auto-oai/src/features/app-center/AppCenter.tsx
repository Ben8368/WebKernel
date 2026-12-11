import { useEffect, useRef, useState } from 'react';
import { LineIcon } from 'auto-oai-src/shared/LineIcon';
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore';
import {
  appStorageKey, installApp, installedApps, prepareApp, refreshCatalog, setAppState,
  type InstalledSnapshot, type InstallCandidate,
} from '../../../../app-catalog/manager';
import { capabilityLabels, type Catalog, type Entry } from '../../../../app-catalog/protocol';
import { runSandboxApp, type SampleResult } from '../../../../app-catalog/sandbox';
import { locationAppId } from '../../../../location-check/definition';

function message(error: unknown) { return error instanceof Error ? error.message : String(error); }

export default function AppCenter() {
  const openWindow = useWindowStore(state => state.openWindow);
  const [catalog, setCatalog] = useState<Catalog>();
  const [installed, setInstalled] = useState<InstalledSnapshot>();
  const [catalogError, setCatalogError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [onlyInstalled, setOnlyInstalled] = useState(false);
  const [candidate, setCandidate] = useState<InstallCandidate>();
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState('');
  const [output, setOutput] = useState<SampleResult>();
  const controller = useRef<AbortController | null>(null);
  const changing = useRef(false);

  async function refresh() {
    setCatalogError('');
    try { setCatalog(await refreshCatalog()); }
    catch (error) { setCatalog(undefined); setCatalogError(message(error)); }
  }

  async function perform(action: () => Promise<void>) {
    if (changing.current) return;
    changing.current = true;
    setBusy(true);
    setFeedback('');
    try { await action(); }
    catch (error) { setFeedback(message(error)); }
    finally { changing.current = false; setBusy(false); }
  }

  useEffect(() => {
    let open = true;
    function sync() {
      void installedApps().then(state => { if (open) setInstalled(state); })
        .catch(error => { if (open) setFeedback(message(error)); });
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === 'local' && Object.hasOwn(changes, appStorageKey)) sync();
    }
    chrome.storage.onChanged.addListener(changed);
    sync();
    void perform(refresh);
    return () => {
      open = false;
      chrome.storage.onChanged.removeListener(changed);
      controller.current?.abort();
    };
  }, []);

  async function launch(entry: Entry) {
    if (entry.id === locationAppId) {
      openWindow(locationAppId);
      return;
    }
    if (controller.current) return;
    const active = new AbortController();
    controller.current = active;
    setRunning(entry.id);
    setOutput(undefined);
    setFeedback('');
    try { setOutput(await runSandboxApp(entry.id, active.signal)); }
    catch (error) { setFeedback(message(error)); }
    finally { controller.current = null; setRunning(''); }
  }

  const records = installed?.apps ?? [];
  const online = catalog?.apps ?? [];
  const entries = new Map((onlyInstalled ? [] : online).map(entry => [entry.id, entry]));
  for (const app of records) if (!entries.has(app.entry.id)) entries.set(app.entry.id, app.entry);

  return <div className="app-preview store-preview signed-app-center">
    <aside className="app-preview-side" aria-label="应用分类">
      <nav className="app-preview-nav">
        <button type="button" className="app-preview-nav-item" aria-current={!onlyInstalled ? 'true' : undefined} onClick={() => setOnlyInstalled(false)}>
          <LineIcon name="app" />全部应用
        </button>
        <button type="button" className="app-preview-nav-item" aria-current={onlyInstalled ? 'true' : undefined} onClick={() => setOnlyInstalled(true)}>
          <LineIcon name="package" />已安装
        </button>
      </nav>
    </aside>
    <section className="app-preview-content" aria-label="Core 应用目录">
      <header className="signed-app-toolbar">
        <strong>{onlyInstalled ? '已安装应用' : 'Core 应用目录'}</strong>
        <button className="app-tool-button" type="button" disabled={busy} onClick={() => void perform(refresh)}>刷新目录</button>
      </header>
      {catalogError && <p role="alert" className="signed-app-error">{catalogError}</p>}
      {feedback && <p role="status" className="signed-app-feedback">{feedback}</p>}
      {candidate && <section className="signed-app-consent" role="alertdialog" aria-label="应用权限" aria-describedby="app-capabilities">
        <strong>{candidate.artifact.entry.title} {candidate.artifact.entry.version}</strong>
        <p id="app-capabilities">{candidate.capabilities.length ? candidate.capabilities.map(cap => capabilityLabels[cap]).join('、') : '此版本无需宿主权限。'}</p>
        <div className="signed-app-actions">
          <button type="button" className="app-tool-button" disabled={busy} onClick={() => void perform(async () => {
            await installApp(candidate, candidate.capabilities);
            setCandidate(undefined);
            setInstalled(await installedApps());
            setOutput(undefined);
            setFeedback('应用版本安装成功。');
          })}>{candidate.capabilities.length ? '授权并安装' : '确认安装'}</button>
          <button type="button" className="app-tool-button" disabled={busy} onClick={() => {
            setCandidate(undefined);
            setFeedback('已拒绝授权，安装已取消。');
          }}>拒绝授权</button>
        </div>
      </section>}
      {!entries.size && !catalogError && <p className="signed-app-feedback">{busy ? '正在读取签名目录…' : onlyInstalled ? '暂无已安装应用。' : '目录暂无应用。'}</p>}
      <ul className="signed-app-list">
        {[...entries.values()].map(entry => {
          const local = records.find(app => app.entry.id === entry.id);
          const available = online.find(app => app.id === entry.id);
          const revoked = Boolean(local && installed?.revoked.includes(local.entry.manifestSha256));
          const offer = available && !catalog.revokedManifestDigests.includes(available.manifestSha256)
            && local?.entry.version !== available.version;
          return <li key={entry.id} className="signed-app-card">
            <div className="signed-app-card-header">
              <strong>{entry.title}</strong>
              <span>{local ? `已安装 ${local.entry.version} · ${revoked ? '已撤销' : local.enabled ? '已启用' : '已停用'}` : `版本 ${entry.version}`}</span>
            </div>
            <p>{entry.description}</p>
            <div className="signed-app-actions">
              {offer && <button className="app-tool-button" type="button" disabled={busy || !!candidate}
                onClick={() => void perform(async () => setCandidate(await prepareApp(available)))}>{local ? `更新至 ${available.version}` : '安装'}</button>}
              {local && <>
                <button className="app-tool-button" type="button" disabled={busy || !!running || !local.enabled || revoked || !!catalogError}
                  onClick={() => void launch(local.entry)}>{entry.id === locationAppId ? '打开' : '运行'}</button>
                <button className="app-tool-button" type="button" disabled={busy || !!candidate || revoked && !local.enabled}
                  onClick={() => void perform(async () => {
                    await setAppState(entry.id, local.enabled ? 'disable' : 'enable');
                    setInstalled(await installedApps());
                    setOutput(undefined);
                  })}>{local.enabled ? '停用' : '启用'}</button>
                <button className="app-tool-button" type="button" disabled={busy || !!candidate}
                  onClick={() => void perform(async () => {
                    await setAppState(entry.id, 'remove');
                    setInstalled(await installedApps());
                    setOutput(undefined);
                    setFeedback('应用已卸载。');
                  })}>卸载</button>
              </>}
            </div>
          </li>;
        })}
      </ul>
      {running && <div className="signed-app-result" role="status">沙箱应用正在运行…</div>}
      {output && <section className="signed-app-result" aria-label="沙箱应用结果">
        <strong>{output.title}</strong>
        <ul>{output.rows.map((row, index) => <li key={index}>{row}</li>)}</ul>
      </section>}
    </section>
  </div>;
}
