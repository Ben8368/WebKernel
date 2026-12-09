import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  throw new Error("ZIP packaging currently uses Windows PowerShell Compress-Archive.");
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8"));
const { artifactName } = packageJson;
if (typeof artifactName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(artifactName)) {
  throw new Error("package.json artifactName must be a valid build directory name.");
}
const outputDir = resolve(projectRoot, "dist", artifactName);
const zipPath = resolve(projectRoot, "dist", `${artifactName}-v${packageJson.version}.zip`);
const meta = JSON.parse(await readFile(resolve(outputDir, "build-meta.json"), "utf8"));
if (meta.schemaVersion !== 2 || meta.version !== packageJson.version || !meta.signature || !meta.coreApiUrl
  || !(Date.parse(meta.expiresAt) > Date.now())) {
  throw new Error("A signed, unexpired release build is required before packaging.");
}
const psQuote = (value) => `'${value.replaceAll("'", "''")}'`;
const command = `$ErrorActionPreference = 'Stop'; Compress-Archive -Path ${psQuote(outputDir)} -DestinationPath ${psQuote(zipPath)} -Force`;

await rm(zipPath, { force: true });
await new Promise((resolvePromise, rejectPromise) => {
  const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
    cwd: projectRoot,
    stdio: "inherit",
  });
  child.once("error", rejectPromise);
  child.once("exit", (code) => {
    if (code === 0) resolvePromise();
    else rejectPromise(new Error(`PowerShell ZIP packaging failed with exit code ${code}.`));
  });
});

console.log(`Packaged Chrome extension: ${zipPath}`);
