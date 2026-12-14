const repository = 'Ben8368/WebOS';
const extensionReleases = 'https://github.com/Ben8368/WebKernel/releases';

export const releaseSource = {
  index(path: string) { return `https://raw.githubusercontent.com/${repository}/main/${path}`; },
  asset(tag: string, name: string) { return `https://github.com/${repository}/releases/download/${tag}/${name}`; },
  acceptsAsset(source: string) {
    try {
      const url = new URL(source);
      return url.protocol === 'https:' && !url.username && !url.password
        && (url.origin === 'https://github.com' || url.origin === 'https://release-assets.githubusercontent.com');
    } catch {
      return false;
    }
  },
};

export function extensionReleasePage(version: string) {
  return `${extensionReleases}/tag/v${encodeURIComponent(version)}`;
}
