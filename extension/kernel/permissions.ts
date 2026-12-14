const all = '<all_urls>';
export const permissionLabels = {
  tabs: '标签页信息', tabGroups: '标签组', webNavigation: '导航事件',
  bookmarks: '书签', history: '浏览历史', cookies: '网站 Cookie', notifications: '系统通知',
  idle: '空闲状态', 'system.display': '显示器', 'system.storage': '存储设备',
  sessions: '最近关闭的页面', topSites: '常用网站', management: '扩展管理',
  webRequest: '网络请求事件', unlimitedStorage: '扩展存储配额', clipboardWrite: '写入剪贴板',
  contextMenus: '右键菜单',
};

export function changePermission(name: string, enable: boolean) {
  const manifest = chrome.runtime.getManifest();
  const permission = manifest.optional_permissions?.find(value => value === name);
  if (name === all ? !manifest.optional_host_permissions?.includes(name) :
    !Object.hasOwn(permissionLabels, name) || !permission) {
    throw new Error('未声明的浏览器权限。');
  }
  const request: chrome.permissions.Permissions = name === all ? { origins: [all] } : { permissions: [permission as keyof typeof permissionLabels] };
  return enable ? chrome.permissions.request(request) : chrome.permissions.remove(request);
}

export async function permissionSnapshot() {
  const { permissions = [], origins = [] } = await chrome.permissions.getAll();
  const optional = chrome.runtime.getManifest().optional_permissions ?? [];
  return [
    { id: all, label: '所有网站', enabled: origins.includes(all) },
    ...Object.entries(permissionLabels).filter(([id]) => optional.includes(id)).map(([id, label]) =>
      ({ id, label, enabled: permissions.some(value => value === id) })),
  ];
}

export function observePermissions(refresh: () => void) {
  const events = [chrome.permissions.onAdded, chrome.permissions.onRemoved];
  events.forEach(event => event.addListener(refresh));
  return () => events.forEach(event => event.removeListener(refresh));
}
