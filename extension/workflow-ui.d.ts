// 旧版 WebOS 组装时保留完整版的类型检查。工作流构建仍须提供真实入口。
export function mountWorkflow(id: string, container: HTMLElement, signal: AbortSignal): Promise<() => void>;
