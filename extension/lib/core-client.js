import { getReleaseMetadata } from "./build-metadata.js";
import { loadCoreConfig } from "./core-config.js";

export async function assertCoreReady() {
  const result = await requestCore("status");
  if (result?.ready !== true) throw new Error("核心服务没有确认此版本可用。");
  if (result?.engineReady !== true) throw new Error("核心算法未就绪或此版本未获授权。");
}

async function requestCore(endpoint, payload) {
  const meta = await getReleaseMetadata();
  const { apiVersion } = await loadCoreConfig();
  let response;
  try {
    response = await fetch(`${meta.coreApiUrl}/v${apiVersion}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildMeta: meta, ...payload }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error("无法连接核心算法服务；网络不可用时任务会停止。");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.message || `核心服务拒绝请求 (HTTP ${response.status})`);
  return result;
}

export async function getCorePrompt(place, token) {
  const result = await requestCore("prompt", { place, token });
  if (typeof result?.prompt !== "string" || !result.prompt) throw new Error("核心服务没有返回有效提示词。");
  return result.prompt;
}

export async function parseCoreReply(text, token) {
  const result = await requestCore("parse", { text, token });
  return Array.isArray(result?.results) ? result.results : null;
}
