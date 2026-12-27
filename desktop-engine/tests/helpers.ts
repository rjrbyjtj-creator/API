/** Test doubles only. Nothing here is reachable from the runtime path. */
import type { DesktopDriver, Point, UiElement, WindowInfo } from "../src/computer/types.js";
import { EventBus, type EngineEvent } from "../src/events/event-bus.js";
import { Logger } from "../src/logging/logger.js";
import { PermissionManager, type ApprovalRequest, type Approver } from "../src/permissions/permission-manager.js";
import { ScreenEngine } from "../src/screen/screen-engine.js";
import { ToolDispatcher } from "../src/tools/dispatcher.js";
import { ToolRegistry } from "../src/tools/registry.js";

export const window_ = (process = "notepad", extra: Partial<WindowInfo> = {}): WindowInfo => ({ handle: "1", pid: 100, process, title: "t", className: "Notepad", ...extra });

export const control_ = (extra: Partial<UiElement> = {}): UiElement =>
  ({ role: "button", name: "Save", enabled: true, password: false, x: 0, y: 0, width: 10, height: 10, ...extra });

export class FakeDriver implements DesktopDriver {
  pointer: Point = { x: 10, y: 20 };
  underPointer: UiElement | null = null;
  focused: UiElement | null = null;
  list: UiElement[] = [];
  clickedAt: (Point | null)[] = [];
  calls: string[] = [];
  foreground = window_();
  failCapture = false;
  async monitors() { return [{ index: 0, x: 0, y: 0, width: 1920, height: 1080, primary: true }, { index: 1, x: -1280, y: 0, width: 1280, height: 720, primary: false }]; }
  async capture() { if (this.failCapture) throw new Error("capture failed"); this.calls.push("capture"); return { base64: "aGVsbG8=", width: 100, height: 50 }; }
  async move() { this.calls.push("move"); }
  async click(_button: "left" | "right", _count: 1 | 2, at: Point | null) { this.calls.push("click"); this.clickedAt.push(at); }
  async cursor() { return this.pointer; }
  async controlAt(at: Point | null) { return at ? this.underPointer : this.focused; }
  async controls(_max: number) { return this.list; }
  async drag() { this.calls.push("drag"); }
  async scroll() { this.calls.push("scroll"); }
  async typeText(text: string) { this.calls.push("type:" + text); }
  async pressKey() { this.calls.push("key"); }
  async openUrl(url: string) { this.calls.push("url:" + url); }
  async foregroundWindow() { return this.foreground; }
  async windowAt() { return this.foreground; }
  async confirm() { return true; }
  dispose() { this.calls.push("dispose"); }
}

export class FakeApprover implements Approver {
  asked: ApprovalRequest[] = [];
  /** Simulates what happens on screen while the dialog is open. */
  whileOpen: () => void = () => {};
  constructor(public answer: boolean | "hang" | "throw" = true) {}
  async confirm(request: ApprovalRequest): Promise<boolean> {
    this.asked.push(request);
    this.whileOpen();
    if (this.answer === "throw") throw new Error("dialog crashed");
    if (this.answer === "hang") return new Promise(() => {});
    return this.answer;
  }
}

export function quietLogger(lines: string[] = []): Logger { return new Logger("debug", undefined, undefined, (line) => lines.push(line)); }

export function rig(options: { answer?: FakeApprover["answer"]; approvalTimeoutMs?: number; deadlineMs?: number; screen?: "ask" | "deny" } = {}) {
  const driver = new FakeDriver();
  const events = new EventBus();
  const seen: EngineEvent[] = [];
  events.subscribe((e) => seen.push(e));
  const approver = new FakeApprover(options.answer ?? true);
  const permissions = new PermissionManager(options.screen ?? "ask", approver);
  const screen = new ScreenEngine(driver, events, () => ({ maxDim: 800, quality: 60, maxBytes: 1000 }));
  const dispatcher = new ToolDispatcher({
    registry: new ToolRegistry(), driver, screen, permissions, events, logger: quietLogger(),
    approvalTimeoutMs: options.approvalTimeoutMs ?? 200, deadlineMs: options.deadlineMs ?? 5000, verifyDelayMs: 0,
  });
  let n = 0;
  const run = (name: string, args: Record<string, unknown> = {}, id = `r${++n}`) => dispatcher.dispatch({ id, name, args });
  return { driver, events, seen, approver, permissions, screen, dispatcher, run };
}
