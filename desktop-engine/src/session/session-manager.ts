export class SessionManager {
  private current: { token: string; expiresAt: number } | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(private readonly hooks: { onCreated(expiresAt: number, token: string): void; onExpired(reason: string): void }, private readonly now = Date.now) {}

  set(token: string, expiresInSeconds: number): void {
    this.clear();
    const expiresAt = this.now() + expiresInSeconds * 1000;
    this.current = { token, expiresAt };
    this.timer = setTimeout(() => this.invalidate("session lifetime ended"), Math.min(expiresInSeconds * 1000, 2 ** 31 - 1));
    this.timer.unref();
    this.hooks.onCreated(expiresAt, token);
  }
  /** Tokens live in memory only; they are never written to disk. */
  token(): string | null {
    if (this.current && this.current.expiresAt <= this.now()) this.invalidate("session lifetime ended");
    return this.current?.token ?? null;
  }
  get expiresAt(): number | null { return this.current?.expiresAt ?? null; }
  invalidate(reason: string): void {
    if (!this.current) return;
    this.clear();
    this.hooks.onExpired(reason);
  }
  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.current = null;
  }
}
