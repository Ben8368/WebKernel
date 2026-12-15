export type SampleResult = { title: string; rows: string[] };
type Request = { type: 'request'; requestId: number; method: string; args?: string; version?: 1; input?: Record<string, string> };
type AppMessage = Request | (SampleResult & { type: 'result' }) | { type: 'error'; message: string };

export function createSandboxMessageReader() {
  const requests = new Set<number>();
  return (value: unknown): AppMessage => {
    if (typeof value !== 'object' || value === null) throw new Error('应用发送了无效的消息。');
    const message = value as Record<string, unknown>;
    switch (message.type) {
      case 'request': {
        const { requestId, method, args } = message;
        if (typeof requestId !== 'number' || !Number.isSafeInteger(requestId) || requestId < 1
          || requests.has(requestId) || requests.size >= 8) throw new Error('应用请求次数或编号无效。');
        if (typeof method !== 'string' || method.length > 40
          || (args !== undefined && (typeof args !== 'string' || args.length > 64))) {
          throw new Error('应用请求的方法或参数无效。');
        }
        if (message.version !== undefined || message.input !== undefined) {
          const input = message.input;
          if (message.version !== 1 || args !== undefined || !input || typeof input !== 'object' || Array.isArray(input)
            || Object.getPrototypeOf(input) !== Object.prototype) throw new Error('系统调用版本或参数无效。');
          const keys = Object.keys(input);
          const fields = input as Record<string, unknown>;
          const writing = method === 'vfs.write';
          if (keys.length > (writing ? 2 : 1) || keys.some(key => !['text', 'handle'].includes(key)
            || typeof fields[key] !== 'string' || fields[key].length > (writing && key === 'text' ? 8192 : 64))) {
            throw new Error('系统调用参数无效。');
          }
          requests.add(requestId);
          return { type: 'request', requestId, method, version: 1, input: { ...input } as Record<string, string> };
        }
        requests.add(requestId);
        return { type: 'request', requestId, method, args: typeof args === 'string' ? args : undefined };
      }
      case 'result': {
        const { title, rows } = message;
        if (typeof title !== 'string' || title.length > 120 || !title.trim() || !Array.isArray(rows)
          || rows.length > 20 || !Array.from(rows).every(row => typeof row === 'string' && row.length <= 200)) {
          throw new Error('应用返回了无效的测试结果。');
        }
        return { type: 'result', title, rows: [...rows] };
      }
      case 'error':
        return {
          type: 'error',
          message: typeof message.message === 'string' ? message.message.slice(0, 160) : '沙箱应用运行失败。',
        };
      default:
        throw new Error('应用发送了无效的消息。');
    }
  };
}
