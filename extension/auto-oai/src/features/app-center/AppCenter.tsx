import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LineIcon } from 'auto-oai-src/shared/LineIcon';
import {
  appStorageKey, authorizeLaunch, installApp, installedApps, prepareApp, refreshCatalog, setAppState,
  type InstalledSnapshot, type InstallCandidate,
} from '../../../../app-catalog/manager';
import type { Catalog, Entry } from '../../../../app-catalog/protocol';
import { capabilityLabels } from '../../../../kernel/capabilities';
import { runSandboxApp, type SampleResult } from '../../../../app-catalog/sandbox';
import { compareVersions } from '../../../../lib/core-config';
import { getDesktopApp } from 'auto-oai-src/shell/apps/appRegistry';
import { useWindowStore } from 'auto-oai-src/shell/windows/windowStore';

type StoreView = 'all' | 'latest' | 'installed';
const categories = ['影音娱乐', '摄影录像', 'AI', '下载', '备份同步', '开发工具', '实用效率', '生活', '游戏', '驱动', '设置'];
const retiredAppIds = new Set(['host-capabilities']);
const siteAdapterIds = new Set(['xhs-adapter', 'doubao-adapter']);
const securityCenterDescription = '查看工作台的沙箱与浏览器能力状态，并读取授权范围内的合成测试记录。';
const categoryById: Record<string, string> = {
  'sandbox-sample': '实用效率',
  'host-capabilities': '实用效率',
  'location-check': '实用效率',
  'xhs-adapter': '生活',
  'doubao-adapter': 'AI',
  'workspace-settings': '备份同步',
  fetcher: '下载',
};

function appCategory(entry: Entry) { return categoryById[entry.id] ?? '实用效率'; }
function appTitle(entry: Entry) {
  if (entry.id === 'sandbox-sample') return '安全中心';
  if (entry.id === 'host-capabilities') return '浏览器能力（旧版）';
  if (entry.id === 'xhs-adapter') return '小红书';
  if (entry.id === 'doubao-adapter') return '豆包';
  return getDesktopApp(entry.id)?.title ?? entry.title;
}
function appDescription(entry: Entry) {
  if (entry.id === 'sandbox-sample') return securityCenterDescription;
  if (entry.id === 'host-capabilities') return '此旧版应用已并入安全中心，可在“已安装”中卸载。';
  if (siteAdapterIds.has(entry.id)) return entry.description;
  return entry.description;
}
function message(error: unknown) { return error instanceof Error ? error.message : String(error); }

function AppIcon({ entry, size = 'small' }: { entry: Entry; size?: 'small' | 'large' }) {
  if (siteAdapterIds.has(entry.id)) {
    return <img className={`signed-app-icon signed-app-icon--${size}`} src={`/static/app/icons/installed/${entry.id}.png`} alt="" />;
  }
  const desktop = getDesktopApp(entry.id);
  if (desktop) return <img className={`signed-app-icon signed-app-icon--${size}`} src={desktop.icon} alt="" />;
  if (entry.id === 'sandbox-sample') return <span className={`signed-app-icon signed-app-icon--security signed-app-icon--${size}`} aria-hidden="true">
    <svg viewBox="0 0 64 64" fill="none">
      <path d="M32 8 52 14v16c0 12.1-7.4 21.6-20 27C19.4 51.6 12 42.1 12 30V14l20-6Z" fill="url(#security-shield)" stroke="#fff" strokeWidth="2.5" />
      <path d="m20 19 12-3.7L44 19v11c0 8.2-4.5 15-12 19-7.5-4-12-10.8-12-19V19Z" fill="#fff" fillOpacity=".22" />
      <defs><linearGradient id="security-shield" x1="14" y1="10" x2="49" y2="51" gradientUnits="userSpaceOnUse"><stop stopColor="#d9edff" /><stop offset="1" stopColor="#fff" /></linearGradient></defs>
    </svg>
  </span>;
  return <span className={`signed-app-icon signed-app-icon--fallback signed-app-icon--${size}`} aria-hidden="true"><LineIcon name="app" /></span>;
}

function SecurityPreview() {
  return <div className="signed-app-security-preview" aria-label="安全中心应用预览">
    <div className="signed-app-security-preview-heading">
      <AppIcon entry={{ id: 'sandbox-sample', title: '安全中心', version: '1.1.0', description: '', manifestSha256: '' }} size="large" />
      <div><strong>安全能力概览</strong><span>工作台本地运行</span></div>
    </div>
    <div className="signed-app-security-preview-grid">
      <div><span className="signed-app-security-dot" /><strong>隔离运行</strong><small>独立沙箱</small></div>
      <div><span className="signed-app-security-dot" /><strong>按需授权</strong><small>能力范围可见</small></div>
      <div><span className="signed-app-security-dot" /><strong>合成记录</strong><small>仅用于验证访问</small></div>
    </div>
    <p>安全中心展示扩展工作台提供的沙箱与授权状态，不会扫描设备文件或真实浏览数据。</p>
  </div>;
}

export default function AppCenter() {
  const openWindow = useWindowStore(state => state.openWindow);
  const [catalog, setCatalog] = useState<Catalog>();
  const [installed, setInstalled] = useState<InstalledSnapshot>();
  const [catalogError, setCatalogError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [view, setView] = useState<StoreView>('all');
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [candidate, setCandidate] = useState<InstallCandidate>();
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState('');
  const [output, setOutput] = useState<SampleResult>();
  const controller = useRef<AbortController | null>(null);
  const changing = useRef(false);
  const consentButton = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const consentTrigger = useRef<{ button: HTMLButtonElement; card: Element | null }>(null);

  async function refresh() {
    setCatalogError('');
    try {
      const latest = await refreshCatalog();
      setCatalog(latest);
      setCandidate(previous => {
        if (!previous) return;
        const { id, manifestSha256 } = previous.artifact.entry;
        if (!latest.revokedManifestDigests.includes(manifestSha256)
          && latest.apps.some(entry => entry.id === id && entry.manifestSha256 === manifestSha256)) return previous;
      });
    }
    catch (error) { setCatalog(undefined); setCatalogError(message(error)); }
  }

  useLayoutEffect(() => {
    if (busy) return;
    if (candidate) {
      consentButton.current?.focus();
    } else if (consentTrigger.current) {
      const { button, card } = consentTrigger.current;
      consentTrigger.current = null;
      const cardAction = card?.isConnected ? card.querySelector<HTMLButtonElement>('button:not(:disabled)') : null;
      const target = button.isConnected && !button.disabled ? button : cardAction ?? refreshButton.current;
      target?.focus();
    }
  }, [busy, candidate]);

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
    const desktop = getDesktopApp(entry.id);
    if (desktop) { openWindow(desktop.id); return; }
    if (controller.current) return;
    const active = new AbortController();
    controller.current = active;
    setRunning(entry.id);
    setOutput(undefined);
    setFeedback('');
    try {
      const authorized = await authorizeLaunch(entry.id);
      active.signal.throwIfAborted();
      setOutput(await runSandboxApp(authorized, active.signal));
    }
    catch (error) { setFeedback(message(error)); }
    finally { controller.current = null; setRunning(''); }
  }

  const records = installed?.apps ?? [];
  const online = (catalog?.apps ?? []).filter(entry => !retiredAppIds.has(entry.id));
  const allEntries = new Map(online.map(entry => [entry.id, entry]));
  for (const app of records) if (!retiredAppIds.has(app.entry.id) && !allEntries.has(app.entry.id)) allEntries.set(app.entry.id, app.entry);
  const installedEntries = new Map(records.map(app => [app.entry.id, app.entry]));
  const entries = view === 'installed' ? installedEntries : new Map(allEntries);
  const latestIds = new Set([...online].sort((left, right) => compareVersions(right.version, left.version)).slice(0, 3).map(entry => entry.id));
  const filteredEntries = [...entries.values()].filter(entry => {
    if (view === 'latest' && !latestIds.has(entry.id)) return false;
    if (category !== '全部' && appCategory(entry) !== category) return false;
    const haystack = `${appTitle(entry)} ${appDescription(entry)} ${entry.id} ${appCategory(entry)}`.toLocaleLowerCase();
    return haystack.includes(query.trim().toLocaleLowerCase());
  });
  const detail = selectedId ? allEntries.get(selectedId) ?? installedEntries.get(selectedId) : undefined;
  const securityCenter = online.find(entry => entry.id === 'sandbox-sample') ?? allEntries.get('sandbox-sample');

  function setStoreView(next: StoreView) {
    setSelectedId('');
    setView(next);
    setCategory('全部');
  }

  function prepareInstall(entry: Entry, button: HTMLButtonElement) {
    const available = online.find(item => item.id === entry.id);
    if (!available || busy || candidate) return;
    void perform(async () => {
      const next = await prepareApp(available);
      consentTrigger.current = { button, card: button.closest('.signed-app-card, .signed-app-detail') };
      setCandidate(next);
    });
  }

  function appActions(entry: Entry, inDetail = false) {
    const local = records.find(app => app.entry.id === entry.id);
    const available = online.find(app => app.id === entry.id);
    const revoked = Boolean(local && installed?.revoked.includes(local.entry.manifestSha256));
    const offer = Boolean(available && !catalog?.revokedManifestDigests.includes(available.manifestSha256)
      && local?.entry.version !== available.version);
    return <div className={`signed-app-actions${inDetail ? ' signed-app-actions--detail' : ''}`}>
      {offer && <button className="app-tool-button signed-app-primary" type="button" disabled={busy || !!candidate}
        onClick={event => prepareInstall(available!, event.currentTarget)}>{local ? `更新至 ${available!.version}` : '安装'}</button>}
      {local && <>
        {!siteAdapterIds.has(entry.id) && <button className="app-tool-button" type="button" disabled={busy || !!running || !local.enabled || revoked || !!catalogError}
          onClick={() => void launch(local.entry)}>{getDesktopApp(entry.id) ? '打开' : '运行'}</button>}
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
      {local && <span className="signed-app-install-state">{revoked ? '版本已撤销' : siteAdapterIds.has(entry.id) && local.enabled ? '已安装，供 AutoOAI 使用' : local.enabled ? '已安装' : '已停用'}</span>}
    </div>;
  }

  return <div className="app-preview store-preview signed-app-center">
    <aside className="app-preview-side" aria-label="应用分类">
      <nav className="app-preview-nav">
        <label className="app-search signed-app-search"><LineIcon name="search" /><input aria-label="搜索应用" placeholder="搜索" value={query} onChange={event => {
          setSelectedId('');
          setQuery(event.currentTarget.value);
        }} /></label>
        <button type="button" className="app-preview-nav-item" aria-current={view === 'all' ? 'true' : undefined} onClick={() => setStoreView('all')}>
          <LineIcon name="app" />全部应用
        </button>
        <button type="button" className="app-preview-nav-item" aria-current={view === 'latest' ? 'true' : undefined} onClick={() => setStoreView('latest')}>
          <LineIcon name="clock" />最新发布
        </button>
        <button type="button" className="app-preview-nav-item" aria-current={view === 'installed' ? 'true' : undefined} onClick={() => setStoreView('installed')}>
          <LineIcon name="package" />已安装
        </button>
        <span className="signed-app-category-heading">分类</span>
        {categories.map(item => <button key={item} type="button" className="app-preview-nav-item" aria-current={view === 'all' && category === item ? 'true' : undefined}
          onClick={() => { setSelectedId(''); setView('all'); setCategory(item); }}><LineIcon name={item === '下载' ? 'download' : item === '设置' ? 'gear' : 'app'} />{item}</button>)}
      </nav>
      <div className="app-side-footer app-side-footer--border"><LineIcon name="check" />签名应用目录</div>
    </aside>
    <section className="app-preview-content" aria-label="WebOS 应用目录">
      <header className="signed-app-toolbar">
        <strong>应用中心{detail ? ` / ${appTitle(detail)}` : ''}</strong>
        <button ref={refreshButton} className="app-tool-button" type="button" disabled={busy} onClick={() => void perform(refresh)}><LineIcon name="refresh" />刷新目录</button>
      </header>
      {output && <section className="signed-app-result" aria-label="安全中心运行结果">
        <strong>{output.title}</strong><ul>{output.rows.map((row, index) => <li key={index}>{row}</li>)}</ul>
      </section>}
      {catalogError && <p role="alert" className="signed-app-error">{catalogError}</p>}
      {feedback && <p role="status" className="signed-app-feedback">{feedback}</p>}
      {candidate && <section className="signed-app-consent" role="alertdialog" aria-label="应用权限" aria-describedby="app-capabilities">
        <strong>{candidate.artifact.entry.title} {candidate.artifact.entry.version}</strong>
        <p id="app-capabilities">{candidate.capabilities.length ? candidate.capabilities.map(cap => capabilityLabels[cap]).join('、') : '此版本无需宿主权限。'}</p>
        <div className="signed-app-actions">
          <button type="button" className="app-tool-button signed-app-primary" disabled={busy} onClick={() => void perform(async () => {
            await installApp(candidate, candidate.capabilities);
            setCandidate(undefined);
            setInstalled(await installedApps());
            setOutput(undefined);
            setFeedback('应用版本安装成功。');
          })}>{candidate.capabilities.length ? '授权并安装' : '确认安装'}</button>
          <button ref={consentButton} type="button" className="app-tool-button" disabled={busy} onClick={() => {
            setCandidate(undefined);
            setFeedback('已拒绝授权，安装已取消。');
          }}>拒绝授权</button>
        </div>
      </section>}

      {detail ? <div className="signed-app-detail">
        <button type="button" className="signed-app-back" onClick={() => setSelectedId('')}><LineIcon name="arrowLeft" />返回应用列表</button>
        <section className="signed-app-detail-hero">
          <AppIcon entry={detail} size="large" />
          <div className="signed-app-detail-heading"><h1>{appTitle(detail)}</h1><span>{appCategory(detail)}</span>
            {appActions(detail, true)}
          </div>
        </section>
        <dl className="signed-app-detail-meta">
          <div><dt>开发者</dt><dd>WebOS</dd></div>
          <div><dt>发布来源</dt><dd>签名应用目录</dd></div>
          <div><dt>当前版本</dt><dd>{detail.version}</dd></div>
        </dl>
        <h2>应用介绍</h2>
        {detail.id === 'sandbox-sample' ? <SecurityPreview /> : <div className="signed-app-generic-preview">
          <AppIcon entry={detail} size="large" /><strong>{appTitle(detail)}</strong><span>{appCategory(detail)}</span>
        </div>}
        <p className="signed-app-detail-description">{appDescription(detail)}</p>
        {detail.id === 'sandbox-sample' && <p className="signed-app-detail-note">此应用仅展示扩展工作台的隔离执行与权限能力，不提供病毒扫描或 NAS 文件扫描。</p>}
        {running === detail.id && <div className="signed-app-result" role="status">应用正在启动或运行…</div>}
      </div> : <>
        {view === 'all' && category === '全部' && !query && securityCenter && <button type="button" className="signed-app-feature" onClick={() => setSelectedId(securityCenter.id)}>
          <div className="signed-app-feature-copy"><span>WebOS 精选应用</span><strong>安全中心</strong><p>查看沙箱与浏览器能力状态，了解每个应用获得的授权范围。</p><em>查看应用详情 <LineIcon name="arrowRight" /></em></div>
          <div className="signed-app-feature-art"><AppIcon entry={securityCenter} size="large" /><div><strong>隔离运行</strong><strong>按需授权</strong><strong>本地执行</strong></div></div>
        </button>}
        <div className="signed-app-section-heading"><h1>{view === 'installed' ? '已安装' : view === 'latest' ? '最新发布' : category === '全部' ? '全部应用' : category}</h1><span>{filteredEntries.length} 个应用</span></div>
        {!filteredEntries.length && !catalogError && <p className="signed-app-feedback">{busy ? '正在读取签名目录…' : view === 'installed' ? '暂无已安装应用。' : '没有符合条件的应用。'}</p>}
        <ul className="signed-app-list">
          {filteredEntries.map(entry => {
            const local = records.find(app => app.entry.id === entry.id);
            const revoked = Boolean(local && installed?.revoked.includes(local.entry.manifestSha256));
            return <li key={entry.id} className="signed-app-card">
              <button type="button" className="signed-app-card-main" aria-label={`查看${appTitle(entry)}详情`} onClick={() => setSelectedId(entry.id)}>
                <div className="signed-app-card-heading"><AppIcon entry={entry} /><span><strong>{appTitle(entry)}</strong><small>{appCategory(entry)}</small></span></div>
                <p>{appDescription(entry)}</p>
                <span className="signed-app-card-version">{local ? `已安装 ${local.entry.version} · ${revoked ? '已撤销' : local.enabled ? '已启用' : '已停用'}` : `版本 ${entry.version}`}</span>
              </button>
              {appActions(entry)}
            </li>;
          })}
        </ul>
        {running && !detail && <div className="signed-app-result" role="status">应用正在启动或运行…</div>}
      </>}
    </section>
  </div>;
}
