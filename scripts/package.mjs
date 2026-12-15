import { createPrivateKey, sign, verify } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { releaseProject } from '../extension/lib/release-project.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(resolve(projectRoot, 'package.json'), 'utf8'));
const artifactName = packageJson.artifactName;
if (typeof artifactName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(artifactName)) {
  throw new Error('package.json artifactName must be a valid build directory name.');
}
const outputDir = resolve(projectRoot, 'dist', artifactName);
const zipPath = resolve(projectRoot, 'dist', `${artifactName}-v${packageJson.version}.zip`);
const meta = JSON.parse(await readFile(resolve(outputDir, 'build-meta.json'), 'utf8'));
if (
  meta.schemaVersion !== 4 ||
  meta.version !== packageJson.version ||
  !meta.signature ||
  meta.projectName !== releaseProject(false) ||
  !(Date.parse(meta.expiresAt) > Date.now())
) {
  throw new Error('A signed, unexpired release build is required before packaging.');
}
const entries = await readdir(outputDir, { recursive: true, withFileTypes: true });
const paths = entries
  .filter((entry) => entry.isFile())
  .map((entry) => relative(outputDir, resolve(entry.parentPath, entry.name)))
  .sort();
const allowed =
  /^(?:manifest\.json|build-meta\.json|(?:app-sandbox|guest|workspace|offscreen)\.(?:html|js)|background\.js|workspace\.css|icons\/icon(?:16|48|128)\.png)$/;
if (paths.length !== 15 || paths.some((p) => !allowed.test(p.split(sep).join('/'))))
  throw new Error('扩展产物白名单不匹配。');
const files = await Promise.all(
  paths.map(async (path) => [
    `${artifactName}/${path.split(sep).join('/')}`,
    await readFile(resolve(outputDir, path)),
  ]),
);
files.push([`${artifactName}/LICENSE`, await readFile(resolve(projectRoot, 'LICENSE'))]);
const key = createPrivateKey(Buffer.from(process.env.BUILD_SIGNING_PRIVATE_KEY_B64, 'base64'));
const { signature, ...fields } = meta;
if (!verify('RSA-SHA256', Buffer.from(JSON.stringify(fields)), key, Buffer.from(signature, 'base64')))
  throw new Error('发布凭证无效。');
const zip = zipSync(Object.fromEntries(files), { mtime: new Date(meta.releasedAt) });
await writeFile(zipPath, zip);
await writeFile(zipPath + '.sig', sign('RSA-SHA256', zip, key));

console.log(`Packaged Chrome extension: ${zipPath}`);
