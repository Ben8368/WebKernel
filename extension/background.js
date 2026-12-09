chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true}).catch(console.error);
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true}).catch(console.error);
});
chrome.action.onClicked.addListener(tab => {
  if (tab.windowId != null) chrome.sidePanel.open({windowId: tab.windowId}).catch(console.error);
});
