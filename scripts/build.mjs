import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { formatReleaseTime } from "../extension/lib/release-time.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(projectRoot, "extension");
const distDir = resolve(projectRoot, "dist");
const packageJson = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8"));
const { artifactName } = packageJson;
const isRelease = process.argv.includes("--release");
const releaseLengthMs = 30 * 24 * 60 * 60 * 1000;
let buildSigningPublicKeyB64 = "";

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
  projectName: packageJson.name,
  version: packageJson.version,
  buildId: "",
  releasedAt: "",
  expiresAt: "",
  signature: "",
};

const manifest = JSON.parse(await readFile(resolve(sourceDir, "manifest.json"), "utf8"));
manifest.version = packageJson.version;
if (isRelease) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, BUILD_SIGNING_PRIVATE_KEY_B64, CORE_RUNTIME_PUBLIC_KEY_B64, CHROME_EXTENSION_PUBLIC_KEY_B64 } = process.env;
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
  if (!BUILD_SIGNING_PRIVATE_KEY_B64 || !CORE_RUNTIME_PUBLIC_KEY_B64 || !CHROME_EXTENSION_PUBLIC_KEY_B64) {
    throw new Error("Release packaging requires the signing, Core runtime and Chrome extension public keys.");
  }
  meta.buildId = `github-release-${release.id}`;
  meta.releasedAt = new Date(releasedAt).toISOString();
  meta.expiresAt = new Date(expiresAt).toISOString();
  const privateKey = createPrivateKey(Buffer.from(BUILD_SIGNING_PRIVATE_KEY_B64, "base64").toString("utf8"));
  if (privateKey.asymmetricKeyType !== "rsa") {
    throw new Error("BUILD_SIGNING_PRIVATE_KEY_B64 must contain an RSA private key in PEM format.");
  }
  const signedFields = { ...meta };
  delete signedFields.signature;
  meta.signature = sign("RSA-SHA256", Buffer.from(JSON.stringify(signedFields)), privateKey).toString("base64");
  buildSigningPublicKeyB64 = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64");
  const runtimeKey = createPublicKey({ key: Buffer.from(CORE_RUNTIME_PUBLIC_KEY_B64, "base64"), format: "der", type: "spki" });
  if (runtimeKey.asymmetricKeyType !== "rsa") throw new Error("CORE_RUNTIME_PUBLIC_KEY_B64 must contain an RSA SPKI public key.");

  const chromePublicKey = createPublicKey({
    key: Buffer.from(CHROME_EXTENSION_PUBLIC_KEY_B64, "base64"),
    format: "der",
    type: "spki",
  });
  if (chromePublicKey.asymmetricKeyType !== "rsa") throw new Error("CHROME_EXTENSION_PUBLIC_KEY_B64 must contain an RSA SPKI public key.");
  const publicKeyDer = chromePublicKey.export({ format: "der", type: "spki" });
  manifest.key = publicKeyDer.toString("base64");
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
const bundledDirectories = new Set(["adapters", "lib"]);
const releaseExcludedFiles = new Set(["README.md", "example.csv"]);
await cp(sourceDir, outputDir, {
  recursive: true,
  filter: path => {
    const name = relative(sourceDir, path);
    return !name.endsWith(".ts") && !bundledDirectories.has(name) && !(isRelease && releaseExcludedFiles.has(name));
  },
});
await build({
  entryPoints: {
    background: resolve(sourceDir, "background.ts"),
    overlay: resolve(sourceDir, "overlay.ts"),
    "panel-entry": resolve(sourceDir, "panel-entry.ts"),
  },
  outdir: outputDir,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "chrome120",
  sourcemap: false,
  define: {
    __BUILD_SIGNING_PUBLIC_KEY_B64__: JSON.stringify(buildSigningPublicKeyB64),
    __CORE_RUNTIME_PUBLIC_KEY_B64__: JSON.stringify(process.env.CORE_RUNTIME_PUBLIC_KEY_B64 || ""),
  },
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
