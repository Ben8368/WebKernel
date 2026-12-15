import config from '../release-source.json';

function segment(value: string) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)) throw new Error('发行源路径无效。');
  return value;
}

function coordinate(value: string) {
  if (typeof value !== 'string' || value.split('/').length !== 2) throw new Error('发行源仓库无效。');
  return value.split('/').map(segment).join('/');
}

// 配置仅来自构建输入。签名密钥、协议和下载域名不由目录或应用控制。
export function createReleaseSource(settings: typeof config) {
  if (settings?.schemaVersion !== 1) throw new Error('发行源配置版本无效。');
  const repository = coordinate(settings.repository);
  const branch = segment(settings.branch);
  const extensionRepository = coordinate(settings.extensionRepository);
  return Object.freeze({
    index(path: string) {
      return `https://raw.githubusercontent.com/${repository}/${branch}/${path.split('/').map(segment).join('/')}`;
    },
    asset(tag: string, name: string) {
      return `https://github.com/${repository}/releases/download/${segment(tag)}/${segment(name)}`;
    },
    extensionReleasePage(version: string) {
      return `https://github.com/${extensionRepository}/releases/tag/v${segment(version)}`;
    },
    acceptsAsset(source: string) {
      try {
        const url = new URL(source);
        return url.protocol === 'https:' && !url.username && !url.password
          && (url.origin === 'https://github.com' || url.origin === 'https://release-assets.githubusercontent.com');
      } catch {
        return false;
      }
    },
  });
}

export const releaseSource = createReleaseSource(config);
export const extensionReleasePage = releaseSource.extensionReleasePage;
