// 只向应用传递事件种类与计数，过滤发生在宿主侧。
export function observeDownloadEvents(receive: (type: string) => void) {
  function created(item: chrome.downloads.DownloadItem) {
    if (item.byExtensionId === chrome.runtime.id) receive('created');
  }
  chrome.downloads.onCreated.addListener(created);
  return () => chrome.downloads.onCreated.removeListener(created);
}

export function observeTabEvents(receive: (type: string) => void) {
  const activated = () => receive('activated');
  const removed = () => receive('removed');
  chrome.tabs.onActivated.addListener(activated);
  try { chrome.tabs.onRemoved.addListener(removed); }
  catch (error) { chrome.tabs.onActivated.removeListener(activated); throw error; }
  return () => {
    try { chrome.tabs.onActivated.removeListener(activated); }
    finally { chrome.tabs.onRemoved.removeListener(removed); }
  };
}
