const configUrl = "https://raw.githubusercontent.com/Ben8368/oai-ads-workflow-core/main/runtime-config.json";

export async function loadCoreConfig() {
  let response;
  try {
    response = await fetch(configUrl, {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Error("无法从 GitHub 读取核心仓库配置，请检查网络后重试。");
  }
  if (response.status === 404) throw new Error("核心仓库未公开或运行配置不可访问，核验任务已停用。");
  if (!response.ok) throw new Error(`GitHub 核心配置读取失败 (HTTP ${response.status})。`);

  const config = await response.json().catch(() => null);
  if (config?.schemaVersion !== 1 || config.apiVersion !== 1 || typeof config.enabled !== "boolean") {
    throw new Error("GitHub 核心配置格式无效，或需要更新扩展。");
  }
  if (!config.enabled) {
    const message = typeof config.maintenanceMessage === "string" && config.maintenanceMessage.trim();
    throw new Error(message || "核心仓库已暂停核验任务。");
  }
  return config;
}
