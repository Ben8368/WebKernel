import { getReleaseMetadata } from "./build-metadata.js";
import { loadCoreConfig } from "./core-config.js";

export async function assertCoreReady() {
  const result = await requestCore("status");
  if (result?.ready !== true) throw new Error("核心服务没有确认此版本可用。");
  if (result.engineReady === false) throw new Error("核心算法自检失败或此版本未获授权。");
  if (result.engineReady === true) return;

  // Older core deployments do not report engineReady, so exercise both public
  // algorithm endpoints to verify their behavior without changing user data.
  const token = `LC${"0".repeat(20)}`;
  const prompt = await getCorePrompt("AutoOAI 核心检查", token);
  if (!prompt.includes(token)) throw new Error("核心服务没有生成有效提示词。");
  const images = Array.from({ length: 5 }, (_, index) => ({
    index: index + 1,
    result: "无法确定",
    confidence: "低",
    reason: "核心算法检查",
  }));
  const reply = `${JSON.stringify({ task: token, images })}\nEND_${token}`;
  const parsed = await parseCoreReply(reply, token);
  if (!Array.isArray(parsed) || parsed.length !== 5) {
    throw new Error("核心回复解析算法自检失败。");
  }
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
