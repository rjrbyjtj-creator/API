import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord, ReplicError } from "../core/errors.js";
import { childEnv } from "../security/child-env.js";
import { HelperProcess } from "./helper-process.js";
import type { CaptureLimits, ConfirmDialog, DesktopDriver, Direction, KeyStroke, Monitor, Point, Rect, Shot, UiElement, WindowInfo } from "./types.js";

const SCRIPT = fileURLToPath(new URL("../../../native/windows/replic-helper.ps1", import.meta.url));
const ENTER: KeyStroke = { vk: 13, extended: false };
const TAB: KeyStroke = { vk: 9, extended: false };

/** What a helper killed in the middle of `op` may have left pressed, as a request that lets go of it. */
export function releaseAfter(op: string, params: Record<string, unknown>): { op: string; params: Record<string, unknown> } | null {
  const buttons = op === "click" || op === "drag";
  if (op === "key") {
    const modifiers = Array.isArray(params.modifiers) ? params.modifiers : [];
    const keys = [...modifiers, params.key].filter((value): value is KeyStroke => isRecord(value) && typeof value.vk === "number" && Number.isInteger(value.vk) && typeof value.extended === "boolean");
    return keys.length ? { op: "release", params: { buttons: false, keys } } : null;
  }
  const keys = op === "type" ? [ENTER, TAB] : [];
  const unicode = op === "type" && typeof params.text === "string"
    ? params.text.split("").filter((char) => char !== "\n" && char !== "\t").map((char) => char.charCodeAt(0))
    : [];
  return buttons || keys.length || unicode.length ? { op: "release", params: { buttons, keys, unicode } } : null;
}

export function createWindowsHelper(idleMs: number): HelperProcess {
  // Absolute path prevents PATH hijacking; the helper gets an allowlisted environment.
  const windowsRoot = process.env.SystemRoot?.trim() || process.env.WINDIR?.trim() || "C:\\Windows";
  const powershell = join(windowsRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const env = childEnv();
  return new HelperProcess(() => {
    if (process.platform !== "win32") throw new ReplicError("DRIVER", "Desktop control requires Windows 10/11");
    if (!existsSync(powershell)) throw new ReplicError("DRIVER", `Windows PowerShell was not found: ${powershell}`);
    if (!existsSync(SCRIPT)) throw new ReplicError("DRIVER", `ORBIT Windows helper script was not found: ${SCRIPT}`);
    return spawn(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-ExecutionPolicy", "Bypass", "-File", SCRIPT], { env, windowsHide: true });
  }, idleMs, releaseAfter);
}

function windowInfo(value: unknown): WindowInfo {
  if (!isRecord(value) || typeof value.handle !== "string") throw new ReplicError("DRIVER", "Invalid window information");
  return { handle: value.handle, pid: typeof value.pid === "number" ? value.pid : 0, process: String(value.process ?? ""), title: String(value.title ?? ""), className: String(value.className ?? "") };
}

function uiElement(value: unknown): UiElement | null {
  if (!isRecord(value) || typeof value.role !== "string") return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return {
    role: value.role.slice(0, 20), name: typeof value.name === "string" ? value.name : "",
    enabled: value.enabled === true, password: value.password === true,
    x: x as number, y: y as number, width: width as number, height: height as number,
  };
}

export class WindowsDriver implements DesktopDriver {
  constructor(private readonly helper: HelperProcess) {}

  async monitors(): Promise<Monitor[]> {
    const result = await this.helper.call("monitors", {});
    if (!Array.isArray(result) || result.length === 0) throw new ReplicError("DRIVER", "No monitor found");
    return result as Monitor[];
  }
  async capture(rect: Rect, limits: CaptureLimits, signal?: AbortSignal): Promise<Shot> {
    const result = await this.helper.call("capture", { ...rect, ...limits }, 20_000, signal);
    if (!isRecord(result) || typeof result.base64 !== "string") throw new ReplicError("DRIVER", "Screen capture failed");
    return { base64: result.base64, width: Number(result.width), height: Number(result.height) };
  }
  async move(point: Point, signal?: AbortSignal): Promise<void> { await this.helper.call("move", { ...point }, 20_000, signal); }
  async click(button: "left" | "right", count: 1 | 2, at: Point | null, signal?: AbortSignal): Promise<void> { await this.helper.call("click", { button, count, at }, 20_000, signal); }
  async drag(from: Point, to: Point, signal?: AbortSignal): Promise<void> { await this.helper.call("drag", { from, to }, 20_000, signal); }
  async scroll(direction: Direction, amount: number, at: Point | null, signal?: AbortSignal): Promise<void> { await this.helper.call("scroll", { direction, amount, at }, 20_000, signal); }
  async typeText(text: string, expectedWindow: string, signal?: AbortSignal): Promise<void> { await this.helper.call("type", { text, expected: expectedWindow }, 30_000, signal); }
  async pressKey(key: KeyStroke, modifiers: KeyStroke[], expectedWindow: string, signal?: AbortSignal): Promise<void> {
    await this.helper.call("key", { key, modifiers, expected: expectedWindow }, 20_000, signal);
  }
  async openUrl(url: string, signal?: AbortSignal): Promise<void> { await this.helper.call("open_url", { url }, 20_000, signal); }
  async foregroundWindow(): Promise<WindowInfo> { return windowInfo(await this.helper.call("foreground", {})); }
  async windowAt(point: Point): Promise<WindowInfo> { return windowInfo(await this.helper.call("window_at", { ...point })); }
  async cursor(): Promise<Point> {
    const result = await this.helper.call("cursor", {});
    if (!isRecord(result) || !Number.isInteger(result.x) || !Number.isInteger(result.y)) throw new ReplicError("DRIVER", "Could not read the pointer position");
    return { x: result.x as number, y: result.y as number };
  }
  async controlAt(at: Point | null): Promise<UiElement | null> {
    return uiElement(await this.helper.call("control", at ? { at } : {}, 6_000));
  }
  async controls(max: number): Promise<UiElement[]> {
    const result = await this.helper.call("controls", { max, budgetMs: 1_200 }, 8_000);
    return Array.isArray(result) ? result.map(uiElement).filter((element): element is UiElement => element !== null) : [];
  }
  async confirm(dialog: ConfirmDialog, signal: AbortSignal): Promise<boolean> {
    return (await this.helper.call("confirm", { ...dialog }, dialog.timeoutMs + 8_000, signal)) === true;
  }
  dispose(): void { this.helper.dispose(); }
}
