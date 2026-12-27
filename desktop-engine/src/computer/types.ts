export interface Point { x: number; y: number }
export interface Rect extends Point { width: number; height: number }
export interface Monitor extends Rect { index: number; primary: boolean }
export interface CaptureLimits { maxDim: number; quality: number; maxBytes: number }
export interface Shot { base64: string; width: number; height: number }
export interface WindowInfo { handle: string; pid: number; process: string; title: string; className: string }
export type Direction = "up" | "down" | "left" | "right";
export interface KeyStroke { vk: number; extended: boolean }
/** One accessible control. `role` is the UI Automation control type in lower case; values are never read. */
export interface UiElement extends Rect { role: string; name: string; enabled: boolean; password: boolean }
export interface ConfirmDialog { title: string; message: string; allow: string; deny: string; timeoutMs: number }

/** The only boundary that touches the OS. It offers fixed operations, never "run a command". */
export interface DesktopDriver {
  monitors(): Promise<Monitor[]>;
  capture(rect: Rect, limits: CaptureLimits, signal?: AbortSignal): Promise<Shot>;
  move(point: Point, signal?: AbortSignal): Promise<void>;
  click(button: "left" | "right", count: 1 | 2, at: Point | null, signal?: AbortSignal): Promise<void>;
  drag(from: Point, to: Point, signal?: AbortSignal): Promise<void>;
  scroll(direction: Direction, amount: number, at: Point | null, signal?: AbortSignal): Promise<void>;
  typeText(text: string, expectedWindow: string, signal?: AbortSignal): Promise<void>;
  pressKey(key: KeyStroke, modifiers: KeyStroke[], expectedWindow: string, signal?: AbortSignal): Promise<void>;
  openUrl(url: string, signal?: AbortSignal): Promise<void>;
  foregroundWindow(): Promise<WindowInfo>;
  windowAt(point: Point): Promise<WindowInfo>;
  cursor(): Promise<Point>;
  /** The control at a point, or the one with keyboard focus when `at` is null. Null if the app exposes none. */
  controlAt(at: Point | null): Promise<UiElement | null>;
  /** Controls of the foreground window. Best effort: bounded in count and time. */
  controls(max: number): Promise<UiElement[]>;
  confirm(dialog: ConfirmDialog, signal: AbortSignal): Promise<boolean>;
  dispose(): void;
}
