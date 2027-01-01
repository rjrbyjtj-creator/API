/** Allowlist. Names and schemas mirror the backend's DESKTOP_TOOLS (checked by a contract test). */
import type { PermissionLevel } from "../permissions/permission-manager.js";
import type { ObjectSchema, Property } from "./schema.js";

export interface ToolDefinition { name: string; level: PermissionLevel; screen: boolean; schema: ObjectSchema }

const coord: Property = { type: "number", minimum: 0, maximum: 1000 };
const def = (name: string, level: PermissionLevel, properties: Record<string, Property> = {}, required: string[] = [], screen = false): ToolDefinition =>
  ({ name, level, screen, schema: { properties, required } });
const point = { x: coord, y: coord };

const DEFINITIONS: ToolDefinition[] = [
  def("view_screen", "READ_ONLY", {}, [], true),
  def("view_region", "READ_ONLY", { left: coord, top: coord, right: coord, bottom: coord }, ["left", "top", "right", "bottom"], true),
  def("move_mouse", "STANDARD", point, ["x", "y"]),
  def("left_click", "SENSITIVE", point),
  def("right_click", "SENSITIVE", point),
  def("double_click", "SENSITIVE", point),
  def("drag", "SENSITIVE", { startX: coord, startY: coord, endX: coord, endY: coord }, ["startX", "startY", "endX", "endY"]),
  def("scroll", "STANDARD", { direction: { type: "string", enum: ["up", "down", "left", "right"] }, amount: { type: "number", minimum: 1, maximum: 20 }, ...point }, ["direction", "amount"]),
  def("type_text", "SENSITIVE", { text: { type: "string", minLength: 1, maxLength: 4000 } }, ["text"]),
  def("press_key", "SENSITIVE", { key: { type: "string", maxLength: 20 }, modifiers: { type: "array", items: { type: "string" }, maxItems: 3 } }, ["key"]),
  def("open_url", "SENSITIVE", { url: { type: "string", maxLength: 2048 } }, ["url"]),
  def("wait", "READ_ONLY", { milliseconds: { type: "number", minimum: 50, maximum: 10_000 } }, ["milliseconds"]),
];

export class ToolRegistry {
  private readonly tools = new Map(DEFINITIONS.map((d) => [d.name, d]));
  private readonly enabled = new Set(DEFINITIONS.map((d) => d.name));
  get(name: string): ToolDefinition | undefined { return this.enabled.has(name) ? this.tools.get(name) : undefined; }
  names(): string[] { return [...this.tools.keys()]; }
  list(): ToolDefinition[] { return [...this.tools.values()]; }
  isEnabled(name: string): boolean { return this.enabled.has(name); }
  setEnabled(name: string, enabled: boolean): boolean {
    if (!this.tools.has(name)) throw new Error(`Unknown desktop tool: ${name}`);
    if (enabled) this.enabled.add(name); else this.enabled.delete(name);
    return this.enabled.has(name);
  }
}
