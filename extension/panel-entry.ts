export {};

if (window.parent === window) {
  await import('./panel');
} else {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('token');
  if (token && await chrome.runtime.sendMessage({type: 'location-checker:claim-overlay', token})) {
    document.documentElement.classList.add('embedded');
    await import('./panel');
  }
}
