import { authorizeLaunch } from '../app-catalog/manager';
import type { Artifact } from '../app-catalog/protocol';
import { locationAppId } from './definition';
import type { DoubaoAdapter, XhsAdapter } from './site-adapters';

export async function getLocationWorkflow(pinned?: Artifact) {
  const { app, executable } = await authorizeLaunch(locationAppId, pinned);
  if (executable.runtime !== 'workflow') throw new Error('此应用需要地点核验工作流。');
  const artifact: Artifact = { entry: app.entry, manifestText: app.manifestText, source: app.source };
  return { artifact, definition: executable.definition };
}

export async function getSiteAdapter(id: 'xhs-adapter', pinned?: Artifact): Promise<{ artifact: Artifact; adapter: XhsAdapter }>;
export async function getSiteAdapter(id: 'doubao-adapter', pinned?: Artifact): Promise<{ artifact: Artifact; adapter: DoubaoAdapter }>;
export async function getSiteAdapter(id: 'xhs-adapter' | 'doubao-adapter', pinned?: Artifact): Promise<{ artifact: Artifact; adapter: XhsAdapter | DoubaoAdapter }> {
  const { app, executable } = await authorizeLaunch(id, pinned);
  if (executable.runtime !== 'site-adapter' || executable.adapter.id !== id) throw new Error('此应用不是受支持的网站适配包。');
  const artifact: Artifact = { entry: app.entry, manifestText: app.manifestText, source: app.source };
  return { artifact, adapter: executable.adapter };
}
