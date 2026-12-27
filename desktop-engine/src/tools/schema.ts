/** Small validator for the JSON-Schema subset used by the backend tool declarations. */
import { isRecord } from "../core/errors.js";

export type Property =
  | { type: "number"; minimum?: number; maximum?: number }
  | { type: "string"; minLength?: number; maxLength?: number; enum?: readonly string[] }
  | { type: "array"; items: { type: "string" }; maxItems?: number };

export interface ObjectSchema { properties: Record<string, Property>; required: readonly string[] }

export function validate(schema: ObjectSchema, value: unknown): string | null {
  if (!isRecord(value)) return "arguments must be an object";
  for (const key of schema.required) if (!Object.hasOwn(value, key)) return `missing "${key}"`;
  for (const [key, item] of Object.entries(value)) {
    const rule = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (!rule) return `unexpected "${key.slice(0, 30)}"`;
    if (rule.type === "number") {
      if (typeof item !== "number" || !Number.isFinite(item)) return `"${key}" must be a number`;
      if (item < (rule.minimum ?? -Infinity) || item > (rule.maximum ?? Infinity)) return `"${key}" is out of range`;
    } else if (rule.type === "string") {
      if (typeof item !== "string") return `"${key}" must be a string`;
      if (item.length < (rule.minLength ?? 0) || item.length > (rule.maxLength ?? Infinity)) return `"${key}" has an invalid length`;
      if (rule.enum && !rule.enum.includes(item)) return `"${key}" is not an allowed value`;
    } else if (!Array.isArray(item) || item.length > (rule.maxItems ?? Infinity) || !item.every((v) => typeof v === "string" && v.length <= 20)) {
      return `"${key}" must be a short list of strings`;
    }
  }
  return null;
}
