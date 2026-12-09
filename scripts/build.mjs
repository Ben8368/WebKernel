import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(projectRoot, "extension");
const distDir = resolve(projectRoot, "dist");
const packageJson = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8"));
const { artifactName } = packageJson;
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
  schemaVersion: 2,
  projectName: packageJson.name,
  version: packageJson.version,
  buildId: "",
  releasedAt: "",
  expiresAt: "",
  coreApiUrl: "",
};

const manifest = JSON.parse(await readFile(resolve(sourceDir, "manifest.json"), "utf8"));
manifest.version = packageJson.version;
if (isRelease) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, CORE_API_URL, BUILD_SIGNING_PRIVATE_KEY_B64, CHROME_EXTENSION_PUBLIC_KEY_B64 } = process.env;
  if (GITHUB_EVENT_NAME !== "release" || !GITHUB_EVENT_PATH) {
    throw new Error("Release packaging requires the GitHub release.published event.");
  }
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
  const release = event.release;
  const releasedAt = Date.parse(release?.published_at);
  if (event.action !== "published" || release?.draft !== false || release.prerelease !== false
    || release.tag_name !== `v${packageJson.version}` || !Number.isSafeInteger(release.id)
    || release.id < 1 || !Number.isFinite(releasedAt)) {
    throw new Error(`A published stable GitHub Release tagged v${packageJson.version} is required.`);
  }
  const expiresAt = releasedAt + releaseLengthMs;
  const now = Date.now();
  if (releasedAt > now || now >= expiresAt) throw new Error("GitHub Release is outside its 30-day lease.");
  if (!CORE_API_URL || !BUILD_SIGNING_PRIVATE_KEY_B64 || !CHROME_EXTENSION_PUBLIC_KEY_B64) {
    throw new Error("Release packaging requires CORE_API_URL, BUILD_SIGNING_PRIVATE_KEY_B64 and CHROME_EXTENSION_PUBLIC_KEY_B64.");
  }
  const api = new URL(CORE_API_URL);
  if (api.protocol !== "https:" || api.pathname !== "/" || api.search || api.hash || api.username || api.password) {
    throw new Error("CORE_API_URL must be an HTTPS origin.");
  }
  meta.buildId = `github-release-${release.id}`;
  meta.releasedAt = new Date(releasedAt).toISOString();
  meta.expiresAt = new Date(expiresAt).toISOString();
  meta.coreApiUrl = api.origin;

  const privateKey = createPrivateKey(Buffer.from(BUILD_SIGNING_PRIVATE_KEY_B64, "base64").toString("utf8"));
  if (privateKey.asymmetricKeyType !== "rsa") {
    throw new Error("BUILD_SIGNING_PRIVATE_KEY_B64 must contain an RSA private key in PEM format.");
  }
  meta.signature = sign("RSA-SHA256", Buffer.from(JSON.stringify(meta)), privateKey).toString("base64");

  const chromePublicKey = createPublicKey({
    key: Buffer.from(CHROME_EXTENSION_PUBLIC_KEY_B64, "base64"),
    format: "der",
    type: "spki",
  });
  if (chromePublicKey.asymmetricKeyType !== "rsa") throw new Error("CHROME_EXTENSION_PUBLIC_KEY_B64 must contain an RSA SPKI public key.");
  const publicKeyDer = chromePublicKey.export({ format: "der", type: "spki" });
  manifest.key = publicKeyDer.toString("base64");
  manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), `${api.origin}/*`])];
  const extensionId = createHash("sha256").update(publicKeyDer).digest("hex").slice(0, 32)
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
await cp(sourceDir, outputDir, { recursive: true });
await writeFile(resolve(outputDir, "build-meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
await writeFile(resolve(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Built ${artifactName} ${packageJson.version}: ${relative(projectRoot, outputDir)}`);
if (isRelease) {
  console.log(`Published at: ${meta.releasedAt} (UTC)`);
  console.log(`Expires at: ${meta.expiresAt} (UTC)`);
} else {
  console.log("Unsigned development build for UI testing.");
}
