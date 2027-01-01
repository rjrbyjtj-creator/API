/** Turns validated arguments into a concrete action: semantic checks, approval text and execution. */
import type { DesktopDriver, Direction, Point, UiElement, WindowInfo } from "../computer/types.js";
import { ReplicError, toReplicError } from "../core/errors.js";
import type { ScreenEngine } from "../screen/screen-engine.js";
import { checkKeyCombo, checkText, checkUrl, cleanLabel, isProtectedWindow, isSafeInPasswordField } from "../security/policy.js";

export interface ActionContext {
  driver: DesktopDriver; screen: ScreenEngine; signal: AbortSignal;
  /** True for windows that belong to REPLIC or its UI. */
  isOwn(window: WindowInfo): boolean;
}
export interface ActionResult { text: string; imageDataUrl?: string; mutated: boolean }
export interface PointerTarget {
  action: string;
  x: number;
  y: number;
  x2: number;
  y2: number;
  hasEnd: boolean;
}

export interface PreparedAction {
  summary: string;
  /** Physical desktop target for the native overlay; no text or window content is included. */
  pointer?: PointerTarget;
  /** Runs after approval and before `run`: throws if what the user approved is no longer there. */
  confirmTarget?(): Promise<void>;
  run(): Promise<ActionResult>;
}
export type Planner = (context: ActionContext) => Promise<PreparedAction>;

const TYPE_BLOCK = 32;
const sent = (what: string): ActionResult => ({ text: `${what} sent; its effect is not verified.`, mutated: true });
const where = (w: WindowInfo): string => `پنجره: ${cleanLabel(w.title, 80) || "(بدون عنوان)"} [${cleanLabel(w.process) || "?"}]`;

interface Target { window: WindowInfo; control: UiElement | null }

async function controlOrNull(driver: DesktopDriver, at: Point | null): Promise<UiElement | null> {
  try { return await driver.controlAt(at); }
  catch (error) {
    const failure = toReplicError(error);
    if (["CANCELLED", "USER_ABORT", "OUTCOME_UNKNOWN"].includes(failure.code)) throw failure;
    return null;
  }
}

function refuseOwnWindow(window: WindowInfo, isOwn: ActionContext["isOwn"]): void {
  if (isOwn(window)) throw new ReplicError("BLOCKED", "REPLIC's own windows cannot be operated");
}

async function lookAt({ driver, isOwn }: ActionContext, at: Point): Promise<Target> {
  const window = await driver.windowAt(at);
  refuseOwnWindow(window, isOwn);
  return { window, control: await controlOrNull(driver, at) };
}

const describe = ({ window, control }: Target): string =>
  `${where(window)}${control ? `\nکنترل: ${control.role} «${cleanLabel(control.name) || "بدون نام"}»` : ""}`;

/** A dialog can sit open for many seconds; a notification or a new window may take the target's place. */
async function assertUnchanged(driver: DesktopDriver, at: Point, approved: Target, isOwn: ActionContext["isOwn"]): Promise<void> {
  const window = await driver.windowAt(at);
  const control = approved.control ? await controlOrNull(driver, at) : null;
  const replaced = control !== null && (control.role !== approved.control!.role || control.name !== approved.control!.name);
  if (isOwn(window) || window.handle !== approved.window.handle || window.pid !== approved.window.pid || replaced)
    throw new ReplicError("BLOCKED", "The target changed after it was approved; nothing was done");
}

async function keyboardTarget({ driver, isOwn }: ActionContext): Promise<WindowInfo> {
  const window = await driver.foregroundWindow();
  refuseOwnWindow(window, isOwn);
  if (isProtectedWindow(window)) throw new ReplicError("BLOCKED", "Keyboard input into terminals, launchers or system tools is restricted");
  return window;
}

async function assertForegroundUnchanged(driver: DesktopDriver, approved: WindowInfo, isOwn: ActionContext["isOwn"]): Promise<void> {
  const current = await driver.foregroundWindow();
  if (isOwn(current) || current.handle !== approved.handle || current.pid !== approved.pid)
    throw new ReplicError("BLOCKED", "The focused window changed after approval; nothing was typed");
}

async function refusePasswordField(driver: DesktopDriver): Promise<UiElement | null> {
  const field = await controlOrNull(driver, null);
  if (field?.password) throw new ReplicError("BLOCKED", "This is a password field; the user has to type in it themselves");
  return field;
}

function typingBlocks(text: string): string[] {
  const blocks: string[] = [];
  let block: string[] = [];
  for (const char of text) {
    block.push(char);
    if (block.length === TYPE_BLOCK || char === "\t" || char === "\n") { blocks.push(block.join("")); block = []; }
  }
  if (block.length) blocks.push(block.join(""));
  return blocks;
}

async function typeInBlocks(driver: DesktopDriver, text: string, window: string, signal: AbortSignal): Promise<ActionResult> {
  const total = Array.from(text).length;
  let typed = 0;
  let focusMayHaveMoved = false;
  for (const block of typingBlocks(text)) {
    try {
      if (signal.aborted) throw new ReplicError("CANCELLED", "Typing cancelled");
      if (focusMayHaveMoved) await refusePasswordField(driver);
      await driver.typeText(block, window, signal);
    } catch (error) {
      const failure = toReplicError(error);
      throw new ReplicError(failure.code, `${failure.message} (${typed} of ${total} characters had been typed; the next block may be partly typed)`);
    }
    typed += Array.from(block).length;
    focusMayHaveMoved = /[\t\n]$/.test(block);
  }
  return sent(`${total} characters`);
}

function optionalPoint(args: Record<string, unknown>): [number, number] | null {
  if (args.x === undefined && args.y === undefined) return null;
  if (args.x === undefined || args.y === undefined) throw new ReplicError("INVALID_INPUT", "Provide both x and y, or neither");
  return [args.x as number, args.y as number];
}

/** Static checks happen here, before queueing or prompting. `args` already passed the schema. */
export function plan(name: string, args: Record<string, unknown>): Planner {
  const n = (key: string): number => args[key] as number;
  switch (name) {
    case "view_screen":
    case "view_region": {
      const region = name === "view_region" ? { left: n("left"), top: n("top"), right: n("right"), bottom: n("bottom") } : undefined;
      if (region && (region.right - region.left < 20 || region.bottom - region.top < 20)) throw new ReplicError("INVALID_INPUT", "Region is too small or inverted");
      return async ({ screen, signal }) => ({
        summary: "ارسال تصویر صفحه‌نمایش به هوش مصنوعی",
        run: async () => {
          const shot = await screen.capture(region, signal);
          const controls = shot.controls ? `\n${shot.controls}` : "";
          return { text: `Desktop screenshot ${shot.width}x${shot.height}; use normalized coordinates 0..1000.${controls}`, imageDataUrl: shot.dataUrl, mutated: false };
        },
      });
    }
    case "wait": {
      const ms = n("milliseconds");
      return async ({ signal }) => ({
        summary: `انتظار ${ms} میلی‌ثانیه`,
        run: async () => {
          await new Promise<void>((resolve, reject) => {
            const cancel = (): void => { clearTimeout(timer); reject(new ReplicError("CANCELLED", "Wait cancelled")); };
            const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms);
            signal.addEventListener("abort", cancel, { once: true });
          });
          return { text: `Waited ${ms} ms.`, mutated: false };
        },
      });
    }
    case "move_mouse": return async ({ driver, screen, signal }) => {
      const to = screen.toPixel(n("x"), n("y"));
      return { summary: `حرکت ماوس به (${to.x}, ${to.y})`, pointer: { action: name, x: to.x, y: to.y, x2: to.x, y2: to.y, hasEnd: false }, run: async () => { await driver.move(to, signal); return sent("Pointer move"); } };
    };
    case "left_click":
    case "right_click":
    case "double_click": {
      const at = optionalPoint(args);
      const button = name === "right_click" ? "right" : "left";
      const label = name === "right_click" ? "کلیک راست" : name === "double_click" ? "دابل‌کلیک" : "کلیک چپ";
      return async (context) => {
        const { driver, screen, signal } = context;
        // Snapshot the pointer before approval; after approval it will be on the dialog button.
        const pixel = at ? screen.toPixel(...at) : await driver.cursor();
        const target = await lookAt(context, pixel);
        if (button === "right" && isProtectedWindow(target.window)) throw new ReplicError("BLOCKED", "Right click in a terminal is restricted");
        return {
          summary: `${label} در (${pixel.x}, ${pixel.y})\n${describe(target)}`,
          pointer: { action: name, x: pixel.x, y: pixel.y, x2: pixel.x, y2: pixel.y, hasEnd: false },
          confirmTarget: () => assertUnchanged(driver, pixel, target, context.isOwn),
          run: async () => { await driver.click(button, name === "double_click" ? 2 : 1, pixel, signal); return sent(name); },
        };
      };
    }
    case "drag": return async (context) => {
      const { driver, screen, signal } = context;
      const from = screen.toPixel(n("startX"), n("startY"));
      const to = screen.toPixel(n("endX"), n("endY"));
      const source = await lookAt(context, from);
      const destination = await lookAt(context, to);
      return {
        summary: `کشیدن از (${from.x}, ${from.y}) به (${to.x}, ${to.y})\nمبدأ: ${describe(source)}\nمقصد: ${describe(destination)}`,
        pointer: { action: name, x: from.x, y: from.y, x2: to.x, y2: to.y, hasEnd: true },
        confirmTarget: async () => { await assertUnchanged(driver, from, source, context.isOwn); await assertUnchanged(driver, to, destination, context.isOwn); },
        run: async () => { await driver.drag(from, to, signal); return sent("Drag"); },
      };
    };
    case "scroll": {
      const at = optionalPoint(args);
      const direction = args.direction as Direction;
      const amount = Math.round(n("amount"));
      return async (context) => {
        const { driver, screen, signal } = context;
        const pixel = at ? screen.toPixel(...at) : await driver.cursor();
        const window = await driver.windowAt(pixel);
        refuseOwnWindow(window, context.isOwn);
        const target = { window, control: null };
        return {
          summary: `اسکرول ${direction} به اندازه ${amount}\n${where(window)}`,
          pointer: { action: name, x: pixel.x, y: pixel.y, x2: pixel.x, y2: pixel.y, hasEnd: false },
          confirmTarget: () => assertUnchanged(driver, pixel, target, context.isOwn),
          run: async () => { await driver.scroll(direction, amount, pixel, signal); return sent(`Scroll ${direction}`); },
        };
      };
    }
    case "type_text": {
      const text = checkText(args.text as string);
      return async (context) => {
        const { driver, signal } = context;
        const window = await keyboardTarget(context);
        const field = await refusePasswordField(driver);
        return {
          summary: `تایپ ${text.length} نویسه (⏎ یعنی Enter)\n${where(window)}${field ? "" : "\nنوع فیلد قابل تشخیص نیست."}\n\n${text.replace(/\n/g, "⏎\n")}`,
          confirmTarget: async () => { await assertForegroundUnchanged(driver, window, context.isOwn); await refusePasswordField(driver); },
          run: () => typeInBlocks(driver, text, window.handle, signal),
        };
      };
    }
    case "press_key": {
      const combo = checkKeyCombo(args.key as string, (args.modifiers as string[] | undefined) ?? []);
      return async (context) => {
        const { driver, signal } = context;
        const window = await keyboardTarget(context);
        const guard = async (): Promise<void> => {
          await assertForegroundUnchanged(driver, window, context.isOwn);
          if (!isSafeInPasswordField(combo.label)) await refusePasswordField(driver);
        };
        await guard();
        return {
          summary: `فشردن کلید ${combo.label}\n${where(window)}`,
          confirmTarget: guard,
          run: async () => { await driver.pressKey(combo.key, combo.modifiers, window.handle, signal); return sent(`Key ${combo.label}`); },
        };
      };
    }
    case "open_url": {
      const url = checkUrl(args.url as string);
      return async ({ driver, signal }) => ({
        summary: `باز کردن نشانی در مرورگر:\nدامنه: \u200E${new URL(url).host}\n\u200E${url}`,
        run: async () => { await driver.openUrl(url, signal); return sent("URL"); },
      });
    }
    default: throw new ReplicError("UNKNOWN_TOOL", "Tool has no implementation");
  }
}
