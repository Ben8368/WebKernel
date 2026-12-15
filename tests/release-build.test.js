import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";

const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const runtimePublicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
const appPublicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
const appRotationPublicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
const chromeKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "webkernel-release-test-"));
  t.after(async () => {
    assert.equal(dirname(root), resolve(tmpdir()));
    await rm(root, { recursive: true, force: true });
  });
  for (const path of ["extension", "scripts", "package.json", "node_modules", "tsconfig.kernel.json", "tsconfig.json", "LICENSE"]) {
    await cp(new URL(`../${path}`, import.meta.url), join(root, path), { recursive: true });
  }
  const eventPath = join(root, "event.json");
  return {
    root,
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: "release",
      GITHUB_SHA: '1'.repeat(40),
      GITHUB_EVENT_PATH: eventPath,
      SYSTEM_PUBLIC_KEY_B64: generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'der'}).toString('base64'),
      CORE_RUNTIME_PUBLIC_KEY_B64: runtimePublicKey.export({ type: "spki", format: "der" }).toString("base64"),
      CORE_APP_PUBLIC_KEY_B64: appPublicKey.export({ type: "spki", format: "der" }).toString("base64"),
      CORE_APP_ROTATION_PUBLIC_KEY_B64: appRotationPublicKey.export({ type: "spki", format: "der" }).toString("base64"),
      BUILD_SIGNING_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64"),
      CHROME_EXTENSION_PUBLIC_KEY_B64: chromeKey.export({ type: "spki", format: "der" }).toString("base64"),
    },
    releasedAt: new Date(Date.now() - 3600000).toISOString(),
    writeEvent: event => writeFile(eventPath, JSON.stringify(event)),
    output: join(root, "dist", "WebKernel"),
  };
}

const run = (fixture, args) => spawnSync(process.execPath, args, {
  cwd: fixture.root, env: fixture.env, encoding: "utf8",
});
const readJson = async path => JSON.parse(await readFile(path, "utf8"));

test("release metadata is tied to the published release and is stable when rebuilt", async t => {
  const copy = await fixture(t);
  await copy.writeEvent({
    action: "published",
    release: { id: 42, draft: false, prerelease: false, tag_name: `v${packageJson.version}`, published_at: copy.releasedAt },
  });
  const args = ["scripts/build.mjs", "--release"];
  for (const name of ['GITHUB_SHA']) {
    const result = run({ ...copy, env: { ...copy.env, [name]: 'main' } }, args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /GITHUB_SHA/);
  }
  for (const name of ["CORE_DRIVER_PUBLIC_KEY_B64", "CORE_APP_ROTATION_PUBLIC_KEY_B64"]) {
    const env = {
      ...copy.env,
      [name]: copy.env.CHROME_EXTENSION_PUBLIC_KEY_B64,

    };
    const reused = run({ ...copy, env }, args);
    assert.equal(reused.status, 1);
    assert.match(reused.stderr, /必须相互独立/);
  }
  const result = run(copy, args);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /发布时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 香港时间 \(UTC\+8\)/);
  assert.match(result.stdout, /授权到期 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 香港时间 \(UTC\+8\)/);
  const { signature, ...meta } = await readJson(join(copy.output, "build-meta.json"));
  assert.equal(meta.schemaVersion, 4);
  assert.equal(meta.projectName, "webkernel");
  assert.ok(!verify("RSA-SHA256", Buffer.from(JSON.stringify({ ...meta, projectName: "webkernel-workflows" })), publicKey, Buffer.from(signature, "base64")));
  assert.equal(meta.releasedAt, copy.releasedAt);
  assert.equal(Date.parse(meta.expiresAt) - Date.parse(meta.releasedAt), 30 * 24 * 60 * 60 * 1000);
  assert.equal(meta.buildId, "github-release-42");
  assert.equal(meta.kernelSha, copy.env.GITHUB_SHA);
  assert.equal(meta.webosSha,undefined);
  assert.ok(verify("RSA-SHA256", Buffer.from(JSON.stringify(meta)), publicKey, Buffer.from(signature, "base64")));
  const manifest = await readJson(join(copy.output, "manifest.json"));
  assert.equal((await readJson(join(copy.root, "extension", "manifest.json"))).version, undefined);
  assert.equal(manifest.version, packageJson.version);
  assert.equal(manifest.key, copy.env.CHROME_EXTENSION_PUBLIC_KEY_B64);
  assert.equal(manifest.name, "WebKernel");
  assert.equal(manifest.short_name, "WebKernel");
  assert.equal(manifest.action.default_title, "打开 WebKernel");
  assert.equal(manifest.description, "WebKernel 系统引导与隔离运行环境");
  assert.deepEqual(manifest.permissions, ["downloads", "system.cpu", "system.memory", "alarms", "storage", "scripting", "offscreen"]);
  assert.ok(!manifest.optional_permissions.includes("unlimitedStorage"));
  assert.deepEqual(manifest.host_permissions, ["https://github.com/*", "https://release-assets.githubusercontent.com/*", "https://raw.githubusercontent.com/*"]);
  assert.deepEqual(manifest.optional_host_permissions, ["<all_urls>"]);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.deepEqual(manifest.sandbox.pages, ["app-sandbox.html", "guest.html"]);
  assert.match(manifest.content_security_policy.sandbox, /worker-src blob:/);
  assert.doesNotMatch(manifest.content_security_policy.sandbox, /allow-same-origin|unsafe-eval/);

  const rebuild = run(copy, args);
  assert.equal(rebuild.status, 0, rebuild.stderr);
  assert.deepEqual(await readJson(join(copy.output, "build-meta.json")), { ...meta, signature });

  const packaging = run(copy, ["scripts/package.mjs"]);
  assert.equal(packaging.status, 0, packaging.stderr);
  const archive = `WebKernel-v${packageJson.version}.zip`;
  assert.deepEqual((await readdir(join(copy.root, "dist"))).sort(), ["WebKernel", archive, archive + ".sig"]);
  const entries = unzipSync(await readFile(join(copy.root, "dist", archive)));
  assert.ok(entries["WebKernel/manifest.json"]);
  assert.deepEqual(Buffer.from(entries["WebKernel/LICENSE"]), await readFile(join(copy.root, "LICENSE")));
  const workspaceScripts = Object.entries(entries)
    .filter(([path]) => path.endsWith(".js"))
    .map(([, bytes]) => Buffer.from(bytes).toString("utf8"))
    .join("\n");
  assert.ok(workspaceScripts.includes(publicKey.export({ type: "spki", format: "der" }).toString("base64")));
  assert.ok(workspaceScripts.includes(copy.env.CORE_RUNTIME_PUBLIC_KEY_B64));
  assert.ok(workspaceScripts.includes(copy.env.CORE_APP_PUBLIC_KEY_B64));
  assert.ok(workspaceScripts.includes(copy.env.CORE_APP_ROTATION_PUBLIC_KEY_B64));
  const background = Buffer.from(entries["WebKernel/background.js"]).toString("utf8");
  assert.ok(background.includes(copy.env.CORE_RUNTIME_PUBLIC_KEY_B64));
  assert.ok(background.includes(publicKey.export({ type: "spki", format: "der" }).toString("base64")));
  assert.ok(!Object.keys(entries).some(path => /\/LocationCheckApp-.+\.js$/.test(path)));
  assert.equal(entries["WebKernel/static/app/icons/default/location-check.svg"], undefined);
  assert.ok(!workspaceScripts.includes(copy.env.BUILD_SIGNING_PRIVATE_KEY_B64));
  for (const file of ["workspace.html", "workspace.js", "workspace.css", "app-sandbox.html", "app-sandbox.js", "guest.html","guest.js","offscreen.js","offscreen.html"]) {
    assert.ok(entries[`WebKernel/${file}`]);
  }
  const workspaceHtml = Buffer.from(entries['WebKernel/workspace.html']).toString('utf8');
  assert.ok(workspaceHtml.includes(`<span>v${packageJson.version}</span>`));
  assert.ok(!workspaceHtml.includes('__WEBKERNEL_VERSION__'));
  assert.equal(entries["WebKernel/archive-worker.js"], undefined);
  assert.equal(entries["WebKernel/startupAppearance.js"], undefined);
  assert.equal(entries["WebKernel/panel-entry.js"], undefined);
  assert.equal(entries["WebKernel/panel.html"], undefined);
  assert.equal(entries["WebKernel/overlay.js"], undefined);
  assert.ok(!Object.keys(entries).some(path => /\/(?:adapters|lib)\//.test(path)));
  assert.equal(entries["WebKernel/README.md"], undefined);
  assert.equal(entries["WebKernel/example.csv"], undefined);

  assert.ok(verify('RSA-SHA256',await readFile(join(copy.root,'dist',archive)),publicKey,await readFile(join(copy.root,'dist',archive+'.sig'))));
  assert.doesNotMatch(workspaceScripts,/xiaohongshu|doubao|location-check|app-center|wallpaper\.webp|核验地点|\.product/);
  assert.ok(workspaceScripts.includes(copy.env.SYSTEM_PUBLIC_KEY_B64));
  await writeFile(join(copy.output, 'build-meta.json'), JSON.stringify({ ...meta, signature, projectName: 'other' }));
  assert.notEqual(run(copy, ["scripts/package.mjs"]).status, 0);
});

test("development builds stay unsigned and draft, expired or mismatched releases cannot be packaged", async t => {
  const copy = await fixture(t);
  const base = { id: 42, draft: false, prerelease: false, tag_name: `v${packageJson.version}`, published_at: copy.releasedAt };
  const development = run(copy, ["scripts/build.mjs"]);
  assert.equal(development.status, 0, development.stderr);
  const meta = await readJson(join(copy.output, "build-meta.json"));
  assert.equal(meta.signature, "");
  assert.equal(meta.schemaVersion, 4);
  const scripts = await Promise.all((await readdir(copy.output))
    .filter(file => file.endsWith(".js"))
    .map(file => readFile(join(copy.output, file), "utf8")));
  assert.ok(!scripts.join("\n").includes(copy.env.CORE_RUNTIME_PUBLIC_KEY_B64));
  for (const change of [{ draft: true }, { tag_name: "v999.0.0" }, { published_at: "2000-01-01T00:00:00.000Z" }]) {
    await copy.writeEvent({ action: "published", release: { ...base, ...change } });
    assert.equal(run(copy, ["scripts/build.mjs", "--release"]).status, 1);
  }
});
