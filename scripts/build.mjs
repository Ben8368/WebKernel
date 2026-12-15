import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { formatReleaseTime } from "../extension/lib/release-time.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(projectRoot, "extension");
const product = resolve(projectRoot, ".product");
const distDir = resolve(projectRoot, "dist");
const packageJson = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8"));
const workflows = process.argv.includes("--workflows");
const artifactName = workflows ? "WebKernelWorkflows" : packageJson.artifactName;
const releaseTag = (workflows ? "workflow-v" : "v") + packageJson.version;
const isRelease = process.argv.includes("--release");
const releaseLengthMs = 30 * 24 * 60 * 60 * 1000;

if (typeof artifactName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(artifactName)) {
  throw new Error("package.json artifactName must be a valid build directory name.");
}
if (!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(packageJson.version)
  || packageJson.version.split(".").some(part => Number(part) > 65535)
  || packageJson.version === "0.0.0") {
  throw new Error("package.json version must be a Chrome-compatible MAJOR.MINOR.PATCH.");
}

const meta = {
  schemaVersion: 3,
  // Preserve the signed release identity independently of the npm and display names.
  projectName: workflows ? "webkernel-workflows" : "oai-ads-workflow",
  version: packageJson.version,
  buildId: "",
  releasedAt: "",
  expiresAt: "",
  signature: "",
};

const manifest = JSON.parse(await readFile(resolve(sourceDir, "manifest.json"), "utf8"));
manifest.version = packageJson.version;
if (workflows) {
  manifest.name = manifest.short_name = "WebKernel 工作流";
  manifest.description = "独立运行签名应用与受信工作流";
  manifest.action.default_title = "打开 WebKernel 工作流";
  manifest.permissions = ["offscreen", "alarms", "storage", "system.cpu", "system.memory", "scripting"];
  delete manifest.optional_permissions;
  const origins = JSON.parse(await readFile(resolve(product, "generated/workflow-origins.json"), "utf8"));
  if (!Array.isArray(origins) || !origins.length || origins.some(origin => typeof origin !== "string"
    || !/^https:\/\/(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/\*$/.test(origin))) throw new Error("工作流站点声明无效。");
  manifest.optional_host_permissions = origins;
}
let buildSigningPublicKey = "";
let coreRuntimePublicKey = "";
function readRsaSpki(name, value) {
  const key = createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "rsa") throw new Error(`${name} must contain an RSA SPKI public key.`);
  return key.export({ format: "der", type: "spki" });
}
function readDistributionPublicKey(name) {
  const value = process.env[name] ?? "";
  if (value && readRsaSpki(name, value).toString("base64") !== value) {
    throw new Error(`${name} must contain a canonical RSA SPKI public key.`);
  }
  return value;
}
const coreAppPublicKey = readDistributionPublicKey("CORE_APP_PUBLIC_KEY_B64");
const coreAppRotationPublicKey = readDistributionPublicKey("CORE_APP_ROTATION_PUBLIC_KEY_B64");
if (coreAppRotationPublicKey && (!coreAppPublicKey || coreAppRotationPublicKey === coreAppPublicKey)) {
  throw new Error("App key rotation requires two distinct RSA app signing keys.");
}
const coreDriverPublicKey = readDistributionPublicKey("CORE_DRIVER_PUBLIC_KEY_B64");
const runtimeKeyName = "CORE_RUNTIME_PUBLIC_KEY_B64";
const chromeKeyName = workflows ? "WORKFLOW_EXTENSION_PUBLIC_KEY_B64" : "CHROME_EXTENSION_PUBLIC_KEY_B64";
const coreRuntimeRotationPublicKey = readDistributionPublicKey("CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64");
const runtimeDer = process.env[runtimeKeyName] && (isRelease || coreDriverPublicKey || coreAppRotationPublicKey || coreRuntimeRotationPublicKey)
  ? readRsaSpki(runtimeKeyName, process.env[runtimeKeyName]) : undefined;
const chromeDer = process.env[chromeKeyName] && (isRelease || coreDriverPublicKey || coreAppRotationPublicKey || coreRuntimeRotationPublicKey)
  ? readRsaSpki(chromeKeyName, process.env[chromeKeyName]) : undefined;
const distributionPeers = [runtimeDer?.toString("base64"), chromeDer?.toString("base64")];
if (coreRuntimeRotationPublicKey && (!runtimeDer
  || [coreAppPublicKey, coreAppRotationPublicKey, coreDriverPublicKey, ...distributionPeers].includes(coreRuntimeRotationPublicKey))) {
  throw new Error("Core runtime key rotation requires a distinct RSA public key.");
}
if (coreDriverPublicKey && [coreAppPublicKey, coreAppRotationPublicKey, ...distributionPeers].includes(coreDriverPublicKey)) {
  throw new Error("The driver key must be separate from the other signing keys.");
}
if (coreAppRotationPublicKey && distributionPeers.includes(coreAppRotationPublicKey)) {
  throw new Error("The app rotation key must be separate from the other signing keys.");
}
if (isRelease) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, BUILD_SIGNING_PRIVATE_KEY_B64 } = process.env;
  if (GITHUB_EVENT_NAME !== "release" || !GITHUB_EVENT_PATH) {
    throw new Error("Release packaging requires the GitHub release.published event.");
  }
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
  const release = event.release;
  const releasedAt = Date.parse(release?.published_at);
  if (event.action !== "published" || release?.draft !== false || release.prerelease !== false
    || release.tag_name !== releaseTag || !Number.isSafeInteger(release.id)
    || release.id < 1 || !Number.isFinite(releasedAt)) {
    throw new Error(`A published stable GitHub Release tagged ${releaseTag} is required.`);
  }
  const expiresAt = releasedAt + releaseLengthMs;
  const now = Date.now();
  if (releasedAt > now || now >= expiresAt) throw new Error("GitHub Release is outside its 30-day lease.");
  if (!BUILD_SIGNING_PRIVATE_KEY_B64 || !runtimeDer || !chromeDer) {
    throw new Error("Release packaging requires the signing, Core runtime and Chrome extension public keys.");
  }
  meta.buildId = `github-release-${release.id}`;
  for (const sha of [process.env.GITHUB_SHA, process.env.WEBOS_SHA]) {
    if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('发布构建需要完整的 GITHUB_SHA 和 WEBOS_SHA。');
  }
  meta.kernelSha = process.env.GITHUB_SHA;
  meta.webosSha = process.env.WEBOS_SHA;
  meta.releasedAt = new Date(releasedAt).toISOString();
  meta.expiresAt = new Date(expiresAt).toISOString();
  const privateKey = createPrivateKey(Buffer.from(BUILD_SIGNING_PRIVATE_KEY_B64, "base64").toString("utf8"));
  if (privateKey.asymmetricKeyType !== "rsa") {
    throw new Error("BUILD_SIGNING_PRIVATE_KEY_B64 must contain an RSA private key in PEM format.");
  }
  const signedFields = { ...meta };
  delete signedFields.signature;
  meta.signature = sign("RSA-SHA256", Buffer.from(JSON.stringify(signedFields)), privateKey).toString("base64");
  buildSigningPublicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64");
  coreRuntimePublicKey = runtimeDer.toString("base64");
  if (workflows) {
    const keys = [chromeDer.toString("base64"), readDistributionPublicKey("CHROME_EXTENSION_PUBLIC_KEY_B64"),
      readDistributionPublicKey("KERNEL_EXTENSION_PUBLIC_KEY_B64"), coreAppPublicKey, buildSigningPublicKey,
      coreRuntimePublicKey, ...[coreDriverPublicKey, coreAppRotationPublicKey, coreRuntimeRotationPublicKey].filter(Boolean)];
    if (keys.includes("") || new Set(keys).size !== keys.length) throw new Error("工作流宿主需要独立的扩展身份和签名公钥。");
  }
  if (coreAppRotationPublicKey && buildSigningPublicKey === coreAppRotationPublicKey) {
    throw new Error("The app rotation key must be separate from the other signing keys.");
  }
  if (coreRuntimeRotationPublicKey && buildSigningPublicKey === coreRuntimeRotationPublicKey) {
    throw new Error("The Core runtime rotation key must be separate from the other signing keys.");
  }
  if (coreDriverPublicKey && buildSigningPublicKey === coreDriverPublicKey) {
    throw new Error("The driver key must be separate from the other signing keys.");
  }

  manifest.key = chromeDer.toString("base64");
  const extensionId = createHash("sha256").update(chromeDer).digest("hex").slice(0, 32)
    .replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  console.log(`Extension origin: chrome-extension://${extensionId}`);
} else {
  meta.signature = "";
}

const outputDir = resolve(distDir, artifactName);
const outputRelativePath = relative(distDir, outputDir);
if (isAbsolute(outputRelativePath) || outputRelativePath.startsWith("..")) {
  throw new Error("Build output must stay inside dist/.");
}

await mkdir(distDir, { recursive: true });
await rm(outputDir, { recursive: true, force: true });
await cp(resolve(sourceDir, "icons"), resolve(outputDir, "icons"), {recursive: true});
if (workflows) {
  for (const file of ["batch.html", "workspace.html", "workspace.css"]) {
    await cp(resolve(sourceDir, "standalone", file), resolve(outputDir, file));
  }
} else await cp(resolve(product, "public"), outputDir, { recursive: true });
await cp(resolve(sourceDir, "app-catalog/app-sandbox.html"), resolve(outputDir, "app-sandbox.html"));
if (!workflows) await cp(resolve(sourceDir, "hal/offscreen.html"), resolve(outputDir, "offscreen.html"));
const commonBuildOptions = {
  outdir: outputDir,
  bundle: true,
  platform: "browser",
  target: "chrome120",
  tsconfig: resolve(projectRoot, "tsconfig.json"),
};
const signingDefines = {
  ...workflows && { __STANDALONE__: "true", __WORKFLOW_HOST__: "true" },
  __CORE_APP_PUBLIC_KEY_B64__: JSON.stringify(coreAppPublicKey),
  __CORE_APP_ROTATION_PUBLIC_KEY_B64__: JSON.stringify(coreAppRotationPublicKey),
  __CORE_DRIVER_PUBLIC_KEY_B64__: JSON.stringify(coreDriverPublicKey),
  __BUILD_SIGNING_PUBLIC_KEY_B64__: JSON.stringify(buildSigningPublicKey),
  __CORE_RUNTIME_PUBLIC_KEY_B64__: JSON.stringify(coreRuntimePublicKey),
  __CORE_RUNTIME_ROTATION_PUBLIC_KEY_B64__: JSON.stringify(coreRuntimeRotationPublicKey),
};
await build({
  ...commonBuildOptions,
  entryPoints: {
    background: resolve(sourceDir, workflows ? "workflow-background.ts" : "background-entry.ts"),
    ...workflows ? { batch: resolve(sourceDir, "standalone/batch.ts") } : { offscreen: resolve(sourceDir, "hal/offscreen-page.ts") },
    "app-sandbox": resolve(sourceDir, "app-catalog/sandbox-page.ts"),
  },
  format: "iife",
  define: signingDefines,
});
await build({
  ...commonBuildOptions,
  entryPoints: {
    workspace: workflows ? resolve(sourceDir, "workflow-workspace.ts") : resolve(product, "shell/app/extensionPageBootstrap.ts"),
  },
  splitting: true,
  format: "esm",
  jsx: "automatic",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    ...signingDefines,
  },
});
if (!workflows) await build({
  ...commonBuildOptions,
  entryPoints: { workspace: resolve(product, "packages/ui/styles/globals.css") },
});
await writeFile(resolve(outputDir, "build-meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
await writeFile(resolve(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Built ${artifactName} ${packageJson.version}: ${relative(projectRoot, outputDir)}`);
if (isRelease) {
  console.log(`发布时间 ${formatReleaseTime(meta.releasedAt)}`);
  console.log(`授权到期 ${formatReleaseTime(meta.expiresAt)}`);
} else {
  console.log("Unsigned development build for UI testing.");
}
