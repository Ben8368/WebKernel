import { observeSite, type SiteTopic } from '../hal/site-events';
import { observeDownloadEvents, observeTabEvents } from '../hal/events';

export class EventSubscriptions {
  constructor(private target?: Parameters<typeof observeSite>[0]) {}
  private subscriptions = new Map<string, { topic: string; counts: Map<string, number>; dispose: () => void; valid?: () => Promise<boolean> }>();
  private closed = false;

  async open(topic: 'tabs' | 'downloads' | SiteTopic) {
    if (this.closed || this.subscriptions.size >= 2) return;
    const handle = crypto.randomUUID();
    const counts = new Map<string, number>();
    const receive = (type: string) => {
      if (this.subscriptions.has(handle)) counts.set(type, Math.min(255, (counts.get(type) ?? 0) + 1));
    };
    if (topic === 'network' || topic === 'navigation') {
      if (!this.target) return;
      const observer = observeSite(this.target, topic, receive, () => this.release(topic, handle));
      this.subscriptions.set(handle, { topic, counts, ...observer });
      if (await observer.valid() && this.subscriptions.has(handle)) return handle;
      return;
    }
    const dispose = (topic === 'tabs' ? observeTabEvents : observeDownloadEvents)(receive);
    this.subscriptions.set(handle, { topic, counts, dispose });
    return handle;
  }

  async take(topic: string, handle: string) {
    const item = this.subscriptions.get(handle);
    if (!item || item.topic !== topic) return;
    if (item.valid && (!await item.valid() || !this.subscriptions.has(handle))) return;
    const events = Array.from(item.counts, ([type, count]) => ({ type, count }));
    item.counts.clear();
    return events;
  }

  release(topic: string, handle: string) {
    const item = this.subscriptions.get(handle);
    if (!item || item.topic !== topic) return false;
    this.subscriptions.delete(handle);
    item.dispose();
    return true;
  }

  close() {
    this.closed = true;
    for (const [handle, item] of this.subscriptions) {
      try { this.release(item.topic, handle); } catch { /* 某个浏览器接口已失效时仍清理其他订阅。 */ }
    }
  }
}
