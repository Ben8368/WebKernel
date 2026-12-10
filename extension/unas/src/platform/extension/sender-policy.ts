import type { ExtensionMessageSender } from './extensionPlatform'

/** Top-level uNAS pages that may drive Link Apps, downloads and the Password Manager entry. */
export function isExtensionPage(sender: ExtensionMessageSender, extensionId: string) {
  if (sender.id !== extensionId || (sender.frameId !== undefined && sender.frameId !== 0)) return false
  try {
    const url = new URL(sender.url || '')
    return url.protocol === 'chrome-extension:' && url.host === extensionId && url.pathname === '/workspace.html'
  } catch { return false }
}
