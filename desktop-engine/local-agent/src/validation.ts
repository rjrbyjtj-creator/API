import { TOOL_NAMES, type ToolName } from "./protocol.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const coordinate = (value: unknown): boolean => finite(value) && value >= 0 && value <= 1000;

export function parseToolRequest(value: unknown): { id: string; name: ToolName; args: Record<string, unknown> } {
  if (!isRecord(value) || value.type !== "tool.execute") throw new Error("Invalid tool request envelope.");
  if (typeof value.id !== "string" || value.id.length < 1 || value.id.length > 128) throw new Error("Invalid tool request ID.");
  if (typeof value.name !== "string" || !TOOL_NAMES.includes(value.name as ToolName)) throw new Error("Tool is not allowed.");
  if (!isRecord(value.args)) throw new Error("Tool arguments must be an object.");
  validateToolArgs(value.name as ToolName, value.args);
  return { id: value.id, name: value.name as ToolName, args: value.args };
}

export function validateToolArgs(name: ToolName, args: Record<string, unknown>): void {
  const allowed: Record<ToolName, string[]> = {
    view_screen: [], view_region: ["left", "top", "right", "bottom"],
    move_mouse: ["x", "y"], left_click: ["x", "y"], right_click: ["x", "y"],
    double_click: ["x", "y"], drag: ["startX", "startY", "endX", "endY"],
    scroll: ["direction", "amount", "x", "y"], type_text: ["text"],
    press_key: ["key", "modifiers"], open_url: ["url"], wait: ["milliseconds"],
  };
  for (const key of Object.keys(args)) {
    if (!allowed[name].includes(key)) throw new Error(`Unexpected argument: ${key}`);
  }

  const required = (key: string) => {
    if (!(key in args)) throw new Error(`Missing required argument: ${key}`);
  };
  const coords = (...keys: string[]) => keys.forEach((key) => {
    required(key);
    if (!coordinate(args[key])) throw new Error(`${key} must be between 0 and 1000.`);
  });

  switch (name) {
    case "view_screen":
      break;
    case "wait":
      if (!finite(args.milliseconds) || args.milliseconds < 50 || args.milliseconds > 10000) throw new Error("milliseconds must be between 50 and 10000.");
      break;
    case "view_region":
      coords("left", "top", "right", "bottom");
      if (Number(args.right) - Number(args.left) < 20 || Number(args.bottom) - Number(args.top) < 20) throw new Error("The selected region is too small.");
      break;
    case "move_mouse":
      coords("x", "y");
      break;
    case "left_click":
    case "right_click":
    case "double_click":
      if (("x" in args) !== ("y" in args)) throw new Error("x and y must be provided together.");
      if ("x" in args) coords("x", "y");
      break;
    case "drag":
      coords("startX", "startY", "endX", "endY");
      break;
    case "scroll":
      if (!new Set(["up", "down", "left", "right"]).has(String(args.direction))) throw new Error("Invalid scroll direction.");
      if (!finite(args.amount) || args.amount < 1 || args.amount > 20) throw new Error("amount must be between 1 and 20.");
      if (("x" in args) !== ("y" in args)) throw new Error("x and y must be provided together.");
      if ("x" in args) coords("x", "y");
      break;
    case "type_text":
      if (typeof args.text !== "string" || args.text.length < 1 || args.text.length > 4000) throw new Error("text must contain 1 to 4000 characters.");
      break;
    case "press_key":
      if (typeof args.key !== "string" || args.key.length < 1 || args.key.length > 24) throw new Error("Invalid key.");
      if (args.modifiers !== undefined && (!Array.isArray(args.modifiers) || args.modifiers.length > 3 || !args.modifiers.every((x) => typeof x === "string" && x.length <= 12))) throw new Error("Invalid key modifiers.");
      break;
    case "open_url": {
      if (typeof args.url !== "string" || args.url.length > 2048) throw new Error("Invalid URL.");
      let url: URL;
      try { url = new URL(args.url); } catch { throw new Error("URL is invalid."); }
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only HTTP and HTTPS URLs are allowed.");
      if (url.username || url.password) throw new Error("URLs containing embedded credentials are not allowed.");
      break;
    }
  }
}