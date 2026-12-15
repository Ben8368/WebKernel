import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { releaseProject } from "../extension/lib/release-project.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8"));
const workflows = process.argv.includes("--workflows");
const artifactName = workflows ? "WebKernelWorkflows" : packageJson.artifactName;
if (typeof artifactName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(artifactName)) {
  throw new Error("package.json artifactName must be a valid build directory name.");
}
const outputDir = resolve(projectRoot, "dist", artifactName);
const zipPath = resolve(projectRoot, "dist", `${artifactName}-v${packageJson.version}.zip`);
const meta = JSON.parse(await readFile(resolve(outputDir, "build-meta.json"), "utf8"));
if (meta.schemaVersion !== 3 || meta.version !== packageJson.version || !meta.signature
  || meta.projectName !== releaseProject(workflows)
  || !(Date.parse(meta.expiresAt) > Date.now())) {
  throw new Error("A signed, unexpired release build is required before packaging.");
}
const entries = await readdir(outputDir, { recursive: true, withFileTypes: true });
const paths = entries.filter(entry => entry.isFile())
  .map(entry => relative(outputDir, resolve(entry.parentPath, entry.name))).sort();
const files = await Promise.all(paths.map(async path => [
  `${artifactName}/${path.split(sep).join("/")}`, await readFile(resolve(outputDir, path)),
]));
files.push([`${artifactName}/LICENSE`, await readFile(resolve(projectRoot, "LICENSE"))]);
await writeFile(zipPath, zipSync(Object.fromEntries(files), { mtime: new Date(meta.releasedAt) }));

console.log(`Packaged Chrome extension: ${zipPath}`);
