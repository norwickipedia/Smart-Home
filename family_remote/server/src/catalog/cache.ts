export class TtlCache<T> {
  private map = new Map<string, { at: number; value: Promise<T> }>();
  constructor(
    private ttlMs: number,
    private max = 500,
  ) {}

  wrap(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.map.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = fn();
    this.map.set(key, { at: Date.now(), value });
    value.catch(() => this.map.delete(key)); // don't cache failures
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
    return value;
  }
}
