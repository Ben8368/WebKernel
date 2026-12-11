import { authorizeLaunch } from '../app-catalog/manager';
import type { Artifact } from '../app-catalog/protocol';
import { locationAppId, readLocationDefinition } from './definition';

export async function getLocationWorkflow(pinned?: Artifact) {
  const { app } = await authorizeLaunch(locationAppId, pinned);
  const artifact: Artifact = { entry: app.entry, manifestText: app.manifestText, source: app.source };
  return { artifact, definition: readLocationDefinition(artifact.source) };
}
