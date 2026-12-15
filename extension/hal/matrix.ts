// 以实际使用的 Promise 方法或字段为准，版本来源见 extension/README.md。
type Status = 'syscall' | 'host' | 'planned';
type Row = {
  since: number | null; constraint?: string;
  api: string; permission?: chrome.runtime.ManifestPermission; status: Status;
  probe: (api: typeof chrome) => unknown; siteAccess?: boolean;
};
const rows: Row[] = [
  { api: 'runtime.getPlatformInfo', since: 99, status: 'syscall', probe: c => c.runtime?.getPlatformInfo },
  { api: 'permissions.contains', since: 96, status: 'host', probe: c => c.permissions?.contains },
  { api: 'storage.local', since: null, permission: 'storage', status: 'syscall', probe: c => c.storage?.local?.get },
  { api: 'system.cpu', since: 91, permission: 'system.cpu', status: 'syscall', probe: c => c.system?.cpu?.getInfo },
  { api: 'system.memory', since: 91, permission: 'system.memory', status: 'syscall', probe: c => c.system?.memory?.getInfo },
  { api: 'system.display', since: 91, constraint: '仅统计显示器，不依赖 ChromeOS 专用字段', permission: 'system.display', status: 'syscall', probe: c => c.system?.display?.getInfo },
  { api: 'idle', since: 116, permission: 'idle', status: 'syscall', probe: c => c.idle?.queryState },
  { api: 'downloads', since: 96, permission: 'downloads', status: 'syscall', probe: c => c.downloads?.search },
  { api: 'alarms', since: 120, constraint: '30 秒闹钟', permission: 'alarms', status: 'host', probe: c => c.alarms?.create },
  { api: 'offscreen', since: 116, constraint: '离屏文档及运行上下文查询', permission: 'offscreen', status: 'host', probe: c => c.offscreen?.createDocument },
  { api: 'clipboard.writeText', since: null, constraint: '仅扩展文档，需安全上下文', permission: 'clipboardWrite', status: 'host', probe: () => globalThis.navigator?.clipboard?.writeText },
  { api: 'tabs.get', since: 88, status: 'host', probe: c => c.tabs?.get },
  { api: 'tabs.metadata', since: 88, constraint: '仅获准时可读受限字段', permission: 'tabs', status: 'host', probe: c => c.tabs?.query },
  { api: 'scripting', since: 106, constraint: '按文档 ID 指定目标', permission: 'scripting', siteAccess: true, status: 'host', probe: c => c.scripting?.executeScript },
  { api: 'tabGroups', since: 90, permission: 'tabGroups', status: 'planned', probe: c => c.tabGroups?.query },
  { api: 'webNavigation', since: 106, constraint: '按文档 ID 过滤', permission: 'webNavigation', siteAccess: true, status: 'syscall', probe: c => c.webNavigation?.onCommitted?.addListener },
  { api: 'bookmarks', since: 90, permission: 'bookmarks', status: 'planned', probe: c => c.bookmarks?.getTree },
  { api: 'history', since: 96, permission: 'history', status: 'planned', probe: c => c.history?.search },
  { api: 'cookies', since: 88, permission: 'cookies', siteAccess: true, status: 'planned', probe: c => c.cookies?.get },
  { api: 'notifications', since: 116, constraint: '受系统通知设置限制', permission: 'notifications', status: 'planned', probe: c => c.notifications?.create },
  { api: 'system.storage', since: 91, constraint: '仅返回平台可见设备', permission: 'system.storage', status: 'planned', probe: c => c.system?.storage?.getInfo },
  { api: 'sessions', since: 96, permission: 'sessions', status: 'planned', probe: c => c.sessions?.getRecentlyClosed },
  { api: 'topSites', since: 96, permission: 'topSites', status: 'planned', probe: c => c.topSites?.get },
  { api: 'management', since: 88, permission: 'management', status: 'planned', probe: c => c.management?.getAll },
  { api: 'webRequest', since: 106, constraint: '按文档 ID 过滤', permission: 'webRequest', siteAccess: true, status: 'syscall', probe: c => c.webRequest?.onCompleted?.addListener },
  { api: 'debugger', since: null, constraint: 'CDP 仅限独立诊断构建，当前禁用', permission: 'debugger', status: 'planned', probe: c => c.debugger?.attach },
  { api: 'runtime.connectNative', since: null, constraint: '仅桌面端且需要本机宿主，当前禁用', permission: 'nativeMessaging', status: 'planned', probe: c => c.runtime?.connectNative },
  { api: 'contextMenus', since: null, constraint: '仅扩展上下文', permission: 'contextMenus', status: 'planned', probe: c => c.contextMenus?.create },
];

export async function capabilityMatrix(browser: typeof chrome = chrome) {
  const manifest = browser.runtime.getManifest();
  const [{ os }, grants] = await Promise.all([browser.runtime.getPlatformInfo(), browser.permissions.getAll()]);
  const granted = new Set<string>(grants.permissions ?? []);
  return rows.map(({ probe, ...row }) => {
    const permission = row.permission;
    const declaration = !permission ? 'none' : manifest.permissions?.includes(permission) ? 'required'
      : manifest.optional_permissions?.some(value => value === permission) ? 'optional' : 'absent';
    const present = typeof probe(browser) === 'function';
    const authorized = !permission || (declaration !== 'absent' && granted.has(permission));
    const availability = row.status === 'planned'
      ? permission === 'debugger' || permission === 'nativeMessaging' ? '默认禁用' : '未实现'
      : declaration === 'absent' ? '当前构建未声明'
      : !authorized ? '待授权'
      : !present ? '接口缺失'
      : row.siteAccess ? '按目标站点检查'
      : row.api === 'clipboard.writeText' ? '需安全上下文' : '可用';
    return { ...row, platform: os, minimumChrome: manifest.minimum_chrome_version, declaration,
      present, granted: authorized, availability };
  });
}
