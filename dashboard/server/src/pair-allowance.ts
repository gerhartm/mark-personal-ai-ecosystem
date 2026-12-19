/**
 * The side-by-side bot page sends one request per model, both carrying the
 * same pair key. The draft rate limit counts such a pair once: the first
 * request is counted as usual, and one more request with the same key within
 * ten minutes goes through without being counted.
 */
export class PairAllowance {
  private readonly pending = new Map<string, number>();

  constructor(private readonly windowMs = 10 * 60_000) {}

  /** True when this request is the other half of a pair whose first request was already counted. */
  isSecond(pair: string, now = Date.now()) {
    for (const [key, at] of this.pending) if (at <= now - this.windowMs) this.pending.delete(key);
    if (!pair || !this.pending.has(pair)) return false;
    this.pending.delete(pair);
    return true;
  }

  /** Remembers a counted request, so the other half of its pair goes through uncounted. */
  counted(pair: string, now = Date.now()) {
    if (pair) this.pending.set(pair, now);
  }
}
