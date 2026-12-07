/** Events invalidate a view; content is always re-read through authorized APIs.
 * Reconnect, focus and a visible-page timer recover missed notifications.
 */
export class ServerRefresh {
  constructor({refresh, events = [], onError = () => {}, intervalMs = 30000,
    root = document, host = window, open = () => new EventSource('/events', {withCredentials:true})}) {
    Object.assign(this, {refresh, onError, root, host});
    this.invalidate = () => this.schedule();
    this.disposeListener = () => this.dispose();
    try {
      this.source = open();
      this.source.addEventListener('open', this.invalidate);
      for (const name of new Set(events)) this.source.addEventListener(name, this.invalidate);
    } catch { /* Focus and visible-page refresh still work without SSE. */ }
    this.interval = host.setInterval(this.invalidate, intervalMs);
    for (const name of ['focus', 'online']) host.addEventListener(name, this.invalidate);
    root.addEventListener('visibilitychange', this.invalidate);
    host.addEventListener('pagehide', this.disposeListener, {once:true});
  }
  schedule() {
    if (this.disposed) return;
    this.dirty = true;
    if (this.root.hidden || this.running || this.timer !== undefined) return;
    this.timer = this.host.setTimeout(() => {this.timer = undefined; void this.flush();}, 180);
  }
  async flush() {
    if (this.disposed || this.root.hidden) return;
    this.dirty = false;
    this.running = true;
    this.controller = new AbortController();
    try { await this.refresh({signal:this.controller.signal}); }
    catch (error) { if (!this.disposed && error.name !== 'AbortError') this.onError(error); }
    finally {
      this.running = false;
      if (this.dirty && !this.disposed) this.schedule();
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.controller?.abort();
    this.source?.close();
    this.host.clearTimeout(this.timer);
    this.host.clearInterval(this.interval);
    for (const name of ['focus', 'online']) this.host.removeEventListener(name, this.invalidate);
    this.root.removeEventListener('visibilitychange', this.invalidate);
    this.host.removeEventListener('pagehide', this.disposeListener);
  }
}
