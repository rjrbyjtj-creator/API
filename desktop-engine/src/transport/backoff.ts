export class Backoff {
  private attempt = 0;
  constructor(private readonly baseMs = 1000, private readonly maxMs = 60_000, private readonly maxAttempts = 30, private readonly random = Math.random) {}
  /** Delay before the next attempt, or null once the attempt budget is spent. */
  next(): number | null {
    if (this.attempt >= this.maxAttempts) return null;
    const ceiling = Math.min(this.maxMs, this.baseMs * 2 ** this.attempt++);
    return Math.round(ceiling / 2 + this.random() * (ceiling / 2));
  }
  reset(): void { this.attempt = 0; }
}
