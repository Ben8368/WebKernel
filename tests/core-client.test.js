import assert from "node:assert/strict";
import test from "node:test";
import { assertCoreReady, getCorePrompt, parseCoreReply } from "../extension/lib/core-client.js";

test("public GitHub configuration gates every core API call", async t => {
  const metadataUrl = "chrome-extension://test/build-meta.json";
  const configUrl = "https://raw.githubusercontent.com/Ben8368/oai-ads-workflow-core/main/runtime-config.json";
  const coreApiUrl = "https://core.example.invalid";
  const config = { schemaVersion: 1, apiVersion: 1, enabled: true };
  let runtimeResponse = () => Response.json(config);
  const coreRequests = [];
  let configRequests = 0;
  globalThis.chrome = { runtime: { getURL: () => metadataUrl } };
  t.after(() => { delete globalThis.chrome; });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === metadataUrl) {
      return Response.json({ schemaVersion: 2, projectName: "oai-ads-workflow", coreApiUrl, signature: "fixture" });
    }
    if (url === configUrl) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers, undefined);
      configRequests++;
      return runtimeResponse();
    }
    const endpoint = new URL(url).pathname;
    assert.equal(new URL(url).origin, coreApiUrl);
    assert.equal(options.method, "POST");
    coreRequests.push(endpoint);
    switch (endpoint) {
      case "/v1/status": return Response.json({ ready: true, engineReady: true });
      case "/v1/prompt": return Response.json({ prompt: "test prompt" });
      case "/v1/parse": return Response.json({ results: [] });
      default: assert.fail(`Unexpected endpoint ${endpoint}`);
    }
  });

  await assertCoreReady();
  assert.equal(await getCorePrompt("东京塔", "LC12345678901234567890"), "test prompt");
  assert.deepEqual(await parseCoreReply("reply", "LC12345678901234567890"), []);
  assert.equal(configRequests, 3);

  runtimeResponse = () => new Response(null, { status: 404 });
  await assert.rejects(assertCoreReady(), /未公开或运行配置不可访问/);
  runtimeResponse = () => Response.json({ ...config, enabled: false, maintenanceMessage: "维护中" });
  await assert.rejects(getCorePrompt("东京塔", "LC12345678901234567890"), /维护中/);
  runtimeResponse = () => Response.json({ ...config, apiVersion: 2 });
  await assert.rejects(parseCoreReply("reply", "LC12345678901234567890"), /格式无效/);
  runtimeResponse = () => { throw new Error("offline"); };
  await assert.rejects(assertCoreReady(), /检查网络/);
  assert.deepEqual(coreRequests, ["/v1/status", "/v1/prompt", "/v1/parse"]);

  runtimeResponse = () => Response.json(config);
  await assertCoreReady();
  assert.equal(coreRequests.at(-1), "/v1/status");
});
