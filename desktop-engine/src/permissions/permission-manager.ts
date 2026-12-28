export type PermissionLevel = "READ_ONLY" | "STANDARD" | "SENSITIVE" | "RESTRICTED";

export interface ApprovalRequest { requestId: string; tool: string; level: PermissionLevel; screen: boolean; summary: string }
export interface Approver { confirm(request: ApprovalRequest, timeoutMs: number, signal: AbortSignal): Promise<boolean> }
export interface Decision { allowed: boolean; reason: string }

const MAX_GRANT_MS = 30 * 60_000;

/** Local, model-independent authorization. Every unclear outcome is "denied". */
export class PermissionManager {
  private screenUntil = 0;
  private standardUntil = 0;

  constructor(private readonly screenPolicy: "ask" | "deny", private readonly approver: Approver | null, private readonly now = Date.now) {}

  grantScreen(ms: number): void { this.screenUntil = this.screenPolicy === "deny" ? 0 : this.expiry(ms); }
  /** Covers pointer movement and scrolling only. Sensitive actions can never be pre-approved. */
  grantStandard(ms: number): void { this.standardUntil = this.expiry(ms); }
  revokeScreen(): void { this.screenUntil = 0; }
  revokeStandard(): void { this.standardUntil = 0; }
  revokeAll(): void { this.revokeScreen(); this.revokeStandard(); }
  screenGranted(): boolean { return this.screenPolicy !== "deny" && this.now() < this.screenUntil; }
  standardGranted(): boolean { return this.now() < this.standardUntil; }

  private expiry(ms: number): number {
    return Number.isFinite(ms) && ms > 0 ? this.now() + Math.min(ms, MAX_GRANT_MS) : 0;
  }

  async authorize(request: ApprovalRequest, timeoutMs: number, signal: AbortSignal, onAsk: () => void = () => {}): Promise<Decision> {
    const { level, screen } = request;
    if (level === "RESTRICTED") return { allowed: false, reason: "restricted" };
    if (screen && this.screenPolicy === "deny") return { allowed: false, reason: "screen access is disabled" };
    if (screen && this.screenGranted()) return { allowed: true, reason: "screen grant" };
    if (!screen && level === "READ_ONLY") return { allowed: true, reason: "read only" };
    if (!screen && level === "STANDARD" && this.now() < this.standardUntil) return { allowed: true, reason: "standard grant" };
    if (!this.approver) return { allowed: false, reason: "no local approver available" };
    if (signal.aborted || timeoutMs <= 0) return { allowed: false, reason: "cancelled or out of time" };

    onAsk();
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const expired = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve(false); }, timeoutMs);
        onAbort = () => resolve(false);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      const approved = await Promise.race([this.approver.confirm(request, timeoutMs, combined), expired]);
      return approved === true && !combined.aborted
        ? { allowed: true, reason: "approved by user" }
        : { allowed: false, reason: "not approved" };
    } catch {
      return { allowed: false, reason: "approval failed" };
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }
}
