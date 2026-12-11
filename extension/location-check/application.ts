import { authorizeLaunch } from '../app-catalog/manager';
import type { Artifact } from '../app-catalog/protocol';
import { locationAppId } from './definition';

export async function getLocationWorkflow(pinned?: Artifact) {
  const { app, executable } = await authorizeLaunch(locationAppId, pinned);
  if (executable.runtime !== 'workflow') throw new Error('此应用需要地点核验工作流。');
  const artifact: Artifact = { entry: app.entry, manifestText: app.manifestText, source: app.source };
  return { artifact, definition: executable.definition };
}
