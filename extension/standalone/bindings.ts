// 独立宿主不注册任何产品的桌面、后台或驱动。
export const bindings: Array<{
  id: string; runtime: string; hostApiVersion: number; entry: string; capabilities: string[]; dependencies: string[];
}> = [];
