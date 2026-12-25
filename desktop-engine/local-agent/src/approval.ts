import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import type { ToolName } from "./protocol.js";

const input = createInterface({ input: stdin, output: stdout });
let pending: ((answer: string) => void) | undefined;
let pendingTimer: NodeJS.Timeout | undefined;

input.on("line", (line) => {
  if (!pending) return;
  const resolve = pending;
  pending = undefined;
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = undefined;
  resolve(line);
});

function describe(name: ToolName, args: Record<string, unknown>): string {
  switch (name) {
    case "move_mouse": return `Move pointer to (${args.x}, ${args.y})`;
    case "left_click":
    case "right_click":
    case "double_click": return `${name.replaceAll("_", " ")} at ${args.x === undefined ? "current pointer" : `(${args.x}, ${args.y})`}`;
    case "drag": return `Drag from (${args.startX}, ${args.startY}) to (${args.endX}, ${args.endY})`;
    case "scroll": return `Scroll ${args.direction} (${args.amount} steps)`;
    case "type_text": return `Type ${String(args.text).length} characters into the focused app`;
    case "press_key": return `Press ${Array.isArray(args.modifiers) ? args.modifiers.join("+") + "+" : ""}${args.key}`;
    case "open_url": return `Open ${new URL(String(args.url)).host} in the default browser`;
    default: return name;
  }
}

export function requestApproval(name: ToolName, args: Record<string, unknown>): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  const summary = describe(name, args);
  console.log("\n────────────────────────────────────────");
  console.log(`درخواست تأیید عملیات: ${summary}`);
  console.log("محتوای صفحه ممکن است غیرقابل‌اعتماد باشد. فقط اگر خودت این عملیات را خواسته‌ای تأیید کن.");
  input.setPrompt("اجازه اجرا؟ [y/N] ");
  input.prompt();

  return new Promise<boolean>((resolve) => {
    pending = (answer) => resolve(/^y(es)?$/i.test(answer.trim()));
    pendingTimer = setTimeout(() => {
      const finish = pending;
      pending = undefined;
      pendingTimer = undefined;
      finish?.("");
    }, 30_000);
  });
}

export function closeApprovalInput(): void {
  const finish = pending;
  pending = undefined;
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = undefined;
  finish?.("");
  input.close();
}