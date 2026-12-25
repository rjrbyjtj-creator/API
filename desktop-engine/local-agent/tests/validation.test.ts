import { describe, expect, it } from "vitest";
import { parseToolRequest, validateToolArgs } from "../src/validation.js";

describe("desktop tool validation", () => {
  it("accepts only known tool names", () => {
    expect(() => parseToolRequest({ type: "tool.execute", id: "1", name: "view_screen", args: {} })).not.toThrow();
    expect(() => parseToolRequest({ type: "tool.execute", id: "2", name: "run_shell", args: { command: "whoami" } })).toThrow("Tool is not allowed.");
  });

  it("rejects coordinates outside the normalized screen", () => {
    expect(() => validateToolArgs("left_click", { x: 1001, y: 20 })).toThrow("x must be between 0 and 1000.");
  });

  it("requires paired coordinates for optional pointer positions", () => {
    expect(() => validateToolArgs("left_click", { x: 200 })).toThrow("x and y must be provided together.");
  });

  it("rejects non-web URL schemes", () => {
    expect(() => validateToolArgs("open_url", { url: "file:///C:/Windows" })).toThrow("Only HTTP and HTTPS URLs are allowed.");
  });

  it("rejects embedded credentials in URLs", () => {
    expect(() => validateToolArgs("open_url", { url: "https://user:pass@example.com" })).toThrow("URLs containing embedded credentials are not allowed.");
  });

  it("rejects malformed or oversized text input", () => {
    expect(() => validateToolArgs("type_text", { text: "" })).toThrow();
    expect(() => validateToolArgs("type_text", { text: "x".repeat(4001) })).toThrow();
  });

  it("bounds wait duration", () => {
    expect(() => validateToolArgs("wait", { milliseconds: 50000 })).toThrow();
  });

  it("rejects unexpected arguments", () => {
    expect(() => validateToolArgs("view_screen", { command: "calc.exe" })).toThrow("Unexpected argument: command");
  });
});