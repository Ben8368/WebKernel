export {};

if (window.parent === window) {
  await import('./panel');
} else {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('token');
  const claim = token && await chrome.runtime.sendMessage({type: 'location-checker:claim-overlay', token});
  if (Number.isInteger(claim?.tabId)) {
    document.documentElement.dataset.hostTabId = String(claim.tabId);
    document.documentElement.classList.add('embedded');
    await import('./panel');
  }
}
