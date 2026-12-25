import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Button, Key, Point, keyboard, mouse } from "@nut-tree-fork/nut-js";
import screenshot from "screenshot-desktop";
import sharp from "sharp";
import { requestApproval } from "./approval.js";
import { READ_ONLY_TOOLS, type ToolName, type ToolResult } from "./protocol.js";
import { validateToolArgs } from "./validation.js";

const execFileAsync = promisify(execFile);
type Frame = { left: number; top: number; width: number; height: number };

const KEY_MAP: Record<string, Key> = {
  enter: Key.Enter, escape: Key.Escape, tab: Key.Tab, backspace: Key.Backspace,
  delete: Key.Delete, space: Key.Space, up: Key.Up, down: Key.Down,
  left: Key.Left, right: Key.Right, home: Key.Home, end: Key.End,
  pageup: Key.PageUp, pagedown: Key.PageDown, control: Key.LeftControl,
  ctrl: Key.LeftControl, alt: Key.LeftAlt, shift: Key.LeftShift,
};

export class DesktopController {
  private frame: Frame | undefined;

  constructor() {
    mouse.config.mouseSpeed = 1200;
    keyboard.config.autoDelayMs = 5;
  }

  async execute(name: ToolName, args: Record<string, unknown>): Promise<ToolResult> {
    validateToolArgs(name, args);
    if (!READ_ONLY_TOOLS.has(name) && !(await requestApproval(name, args))) {
      return { text: `User denied ${name}. No desktop action was performed.` };
    }

    switch (name) {
      case "view_screen":
        return this.capture();
      case "view_region":
        return this.capture({ left: Number(args.left), top: Number(args.top), right: Number(args.right), bottom: Number(args.bottom) });
      case "move_mouse": {
        const p = this.point(args.x, args.y);
        await mouse.move([new Point(p.x, p.y)]);
        return this.verify("Pointer moved.");
      }
      case "left_click":
        await this.optionalMove(args);
        await mouse.click(Button.LEFT);
        return this.verify("Left click completed.");
      case "right_click":
        await this.optionalMove(args);
        await mouse.click(Button.RIGHT);
        return this.verify("Right click completed.");
      case "double_click":
        await this.optionalMove(args);
        await mouse.doubleClick(Button.LEFT);
        return this.verify("Double click completed.");
      case "drag": {
        const start = this.point(args.startX, args.startY);
        const end = this.point(args.endX, args.endY);
        await mouse.move([new Point(start.x, start.y)]);
        await mouse.drag([new Point(start.x, start.y), new Point(end.x, end.y)]);
        return this.verify("Drag completed.");
      }
      case "scroll": {
        await this.optionalMove(args);
        const amount = Math.round(Number(args.amount));
        switch (args.direction) {
          case "up": await mouse.scrollUp(amount); break;
          case "down": await mouse.scrollDown(amount); break;
          case "left": await mouse.scrollLeft(amount); break;
          case "right": await mouse.scrollRight(amount); break;
        }
        return this.verify(`Scrolled ${String(args.direction)}.`);
      }
      case "type_text":
        await keyboard.type(String(args.text));
        return this.verify(`Typed ${String(args.text).length} characters.`);
      case "press_key": {
        const key = this.resolveKey(String(args.key));
        const modifiers = Array.isArray(args.modifiers) ? args.modifiers.map((item) => this.resolveKey(String(item))) : [];
        try {
          for (const modifier of modifiers) await keyboard.pressKey(modifier);
          await keyboard.pressKey(key);
          await keyboard.releaseKey(key);
        } finally {
          for (const modifier of [...modifiers].reverse()) await keyboard.releaseKey(modifier);
        }
        return this.verify("Key press completed.");
      }
      case "open_url": {
        const url = new URL(String(args.url));
        const command = process.platform === "win32" ? "rundll32.exe" : process.platform === "darwin" ? "open" : "xdg-open";
        const commandArgs = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url.toString()] : [url.toString()];
        await execFileAsync(command, commandArgs, { windowsHide: true, timeout: 10_000 });
        return this.verify(`Opened ${url.host} in the default browser.`);
      }
      case "wait": {
        const ms = Math.round(Number(args.milliseconds));
        await new Promise((resolve) => setTimeout(resolve, ms));
        return this.capture();
      }
    }
  }

  private async optionalMove(args: Record<string, unknown>): Promise<void> {
    if (args.x === undefined) return;
    const p = this.point(args.x, args.y);
    await mouse.move([new Point(p.x, p.y)]);
  }

  private point(xValue: unknown, yValue: unknown): { x: number; y: number } {
    if (!this.frame) throw new Error("Capture the screen before using coordinates.");
    const x = Number(xValue);
    const y = Number(yValue);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1000 || y < 0 || y > 1000) {
      throw new Error("Coordinates must be between 0 and 1000.");
    }
    return {
      x: Math.round(this.frame.left + (x / 1000) * (this.frame.width - 1)),
      y: Math.round(this.frame.top + (y / 1000) * (this.frame.height - 1)),
    };
  }

  private resolveKey(input: string): Key {
    const normalized = input.trim().toLowerCase();
    const mapped = KEY_MAP[normalized];
    if (mapped !== undefined) return mapped;
    if (/^[a-z]$/.test(normalized)) return Key[normalized.toUpperCase() as keyof typeof Key] as Key;
    if (/^[0-9]$/.test(normalized)) return Key[`Num${normalized}` as keyof typeof Key] as Key;
    throw new Error(`Unsupported key: ${input}`);
  }

  private async verify(message: string): Promise<ToolResult> {
    await new Promise((resolve) => setTimeout(resolve, 350));
    const result = await this.capture();
    return { text: `${message} A fresh verification screenshot was captured.`, ...(result.imageDataUrl ? { imageDataUrl: result.imageDataUrl } : {}) };
  }

  private async capture(region?: { left: number; top: number; right: number; bottom: number }): Promise<ToolResult> {
    const raw = await screenshot({ format: "png" });
    const source = sharp(raw);
    const metadata = await source.metadata();
    if (!metadata.width || !metadata.height) throw new Error("Could not determine display dimensions.");

    let frame: Frame = { left: 0, top: 0, width: metadata.width, height: metadata.height };
    let output = source;
    if (region) {
      const left = Math.max(0, Math.min(metadata.width - 1, Math.round((region.left / 1000) * metadata.width)));
      const top = Math.max(0, Math.min(metadata.height - 1, Math.round((region.top / 1000) * metadata.height)));
      const right = Math.max(left + 1, Math.min(metadata.width, Math.round((region.right / 1000) * metadata.width)));
      const bottom = Math.max(top + 1, Math.min(metadata.height, Math.round((region.bottom / 1000) * metadata.height)));
      frame = { left, top, width: right - left, height: bottom - top };
      output = source.extract({ left, top, width: frame.width, height: frame.height });
    }

    const jpeg = await output.resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 68, mozjpeg: true }).toBuffer();
    if (jpeg.byteLength > 3_500_000) throw new Error("Screenshot exceeds the safe transfer limit.");
    this.frame = frame;
    return {
      text: `Desktop screenshot ${frame.width}x${frame.height}; use normalized coordinates from 0 to 1000.`,
      imageDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    };
  }
}