import type { Capability } from '../kernel/capabilities';
import { locationAppId, readLocationDefinition } from '../location-check/definition';
import { readSiteAdapter } from '../location-check/site-adapters';

const runtimes = {
  javascript: {
    supports: (api: unknown) => api === 1 || api === 3,
    file: 'app.js',
    accepts: (id: string, capabilities: unknown[], api: unknown) =>
      id !== locationAppId && (api === 1
        ? capabilities.every(capability => capability === 'sample.read')
        : capabilities.every(capability => capability === 'host.capabilities' || capability === 'sample.records')),
    read: (source: string) => ({ runtime: 'javascript' as const, source }),
  },
  desktop: {
    supports: (api: unknown) => api === 4,
    file: 'desktop.json',
    accepts: (id: string, capabilities: unknown[]) =>
      (id === 'workspace-settings' || id === 'fetcher') && capabilities.length === 0,
    read(source: string, id: string) {
      if (JSON.parse(source)?.app !== id) throw new Error('桌面应用入口不匹配。');
      return { runtime: 'desktop', windowId: id } as const;
    },
  },
  workflow: {
    supports: (api: unknown) => api === 2,
    file: 'location-check.json',
    accepts: (id: string, capabilities: unknown[]) =>
      id === locationAppId && capabilities.length === 1 && capabilities[0] === 'location.check',
    read: (source: string) => ({
      runtime: 'workflow', windowId: locationAppId, definition: readLocationDefinition(source),
    } as const),
  },
  'site-adapter': {
    supports: (api: unknown) => api === 5,
    file: 'site-adapter.json',
    accepts: (id: string, capabilities: unknown[]) =>
      (id === 'xhs-adapter' || id === 'doubao-adapter') && capabilities.length === 0,
    read: (source: string, id: string) => ({ runtime: 'site-adapter' as const, adapter: readSiteAdapter(source, id) }),
  },
};

export function resolveRuntime(
  id: string, runtime: unknown, apiVersion: unknown, file: unknown, capabilities: unknown,
) {
  // Legacy manifests have no runtime field. Their host API versions select the same handlers.
  const name = runtime === undefined ? (apiVersion === 1 ? 'javascript' : apiVersion === 2 ? 'workflow' : undefined) : runtime;
  if (typeof name !== 'string' || !Object.hasOwn(runtimes, name)) return undefined;
  const handler = runtimes[name as keyof typeof runtimes];
  if (!handler.supports(apiVersion) || handler.file !== file
    || !Array.isArray(capabilities) || capabilities.length > 2 || new Set(capabilities).size !== capabilities.length
    || !handler.accepts(id, capabilities, apiVersion)) return undefined;
  return { read: (source: string) => handler.read(source, id), capabilities: capabilities as Capability[] };
}
