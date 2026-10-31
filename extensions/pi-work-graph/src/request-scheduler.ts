export type ReadConcurrency = 6 | 8;
/** Option Work Graph fermée ; le FIFO générique reste réutilisable dans les tests. */
export function resolveReadConcurrency(value: unknown = 6): ReadConcurrency {
  if (value !== 6 && value !== 8) throw new Error("Concurrence Work Graph invalide (6 ou 8).");
  return value;
}

/** Per-load FIFO. One slot includes the HTTP body/JSON read, not just headers. */
export class ReadScheduler {
  private limit: number;
  private signal: AbortSignal;
  private active = 0;
  private queue: { start: () => void; reject: (error: Error) => void }[] = [];
  private idleWaiters: (() => void)[] = [];
  private cancel = () => {
    const pending = this.queue.splice(0);
    for (const entry of pending) entry.reject(new Error("Chargement annulé."));
    this.notifyIdle();
  };

  constructor(limit: number, signal: AbortSignal) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new Error("Concurrence invalide.");
    this.limit = limit;this.signal = signal;
    signal.addEventListener("abort", this.cancel, { once: true });
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.signal.aborted) return Promise.reject(new Error("Chargement annulé."));
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ reject, start: () => {
        this.active++;
        void (async () => {
          try {
            if (this.signal.aborted) throw new Error("Chargement annulé.");
            resolve(await task());
          } catch (error) { reject(error); }
          finally { this.active--; this.pump(); }
        })();
      } });
      this.pump();
    });
  }

  private pump() {
    while (!this.signal.aborted && this.active < this.limit && this.queue.length) this.queue.shift()!.start();
    this.notifyIdle();
  }

  private notifyIdle() {
    if (!this.active && !this.queue.length) for (const resolve of this.idleWaiters.splice(0)) resolve();
  }

  idle(): Promise<void> {
    return !this.active && !this.queue.length ? Promise.resolve() : new Promise(resolve => this.idleWaiters.push(resolve));
  }

  dispose() { this.signal.removeEventListener("abort", this.cancel); }
}
