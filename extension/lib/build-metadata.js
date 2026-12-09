let metadataPromise;

export function getBuildMetadata() {
  metadataPromise ||= fetch(chrome.runtime.getURL("build-meta.json"), { cache: "no-store" })
    .then(async response => {
      if (!response.ok) throw new Error("无法读取构建信息，请重新生成扩展构建物。");
      return response.json();
    });
  return metadataPromise;
}

export async function getReleaseMetadata() {
  const meta = await getBuildMetadata();
  if (meta?.schemaVersion !== 2 || meta.projectName !== "oai-ads-workflow"
    || !meta.coreApiUrl || !meta.signature) {
    throw new Error("请安装 GitHub Release 提供的签名版本后运行核验任务。");
  }
  return meta;
}
