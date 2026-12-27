import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const SECRET_KEY = /token|authorization|secret|api[_-]?key|password|pairing[_-]?code|imagedataurl|base64|^(text|args|content|messages|summary)$/i;
const MAX_FILE = 2 * 1024 * 1024;

export class Redactor {
  private readonly secrets = new Set<string>();
  register(secret: string): void { if (secret.length >= 6) this.secrets.add(secret); }
  text(input: string): string {
    let out = input
      .replace(/Bearer\s+[^\s"',]+/gi, "Bearer [REDACTED]")
      .replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, "[DATA]")
      .replace(/AIza[\w-]{16,}|auth_tokens\/[\w-]+/g, "[REDACTED]");
    for (const secret of this.secrets) out = out.split(secret).join("[REDACTED]");
    return out;
  }
  value(input: unknown, depth = 0): unknown {
    if (typeof input === "string") return this.text(input);
    if (typeof input !== "object" || input === null) return input;
    if (depth > 4) return "[DEPTH]";
    if (input instanceof Error) return { name: input.name, message: this.text(input.message) };
    if (Array.isArray(input)) return input.slice(0, 50).map((v) => this.value(v, depth + 1));
    return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[REDACTED]" : this.value(v, depth + 1)]));
  }
}

export class Logger {
  constructor(
    private readonly level: LogLevel = "info",
    private readonly file?: string,
    readonly redactor = new Redactor(),
    private readonly sink: (line: string) => void = (line) => process.stderr.write(line + "\n"),
  ) {
    if (file) mkdirSync(dirname(file), { recursive: true });
  }
  log(level: LogLevel, message: string, data: Record<string, unknown> = {}): void {
    if (ORDER[level] < ORDER[this.level]) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level, message: this.redactor.text(message), ...(this.redactor.value(data) as object) });
    this.sink(line);
    if (!this.file) return;
    try {
      try { if (statSync(this.file).size > MAX_FILE) renameSync(this.file, this.file + ".1"); } catch { /* not created yet */ }
      appendFileSync(this.file, line + "\n", { mode: 0o600 });
    } catch { /* logging must never crash the engine */ }
  }
  debug(m: string, d?: Record<string, unknown>): void { this.log("debug", m, d); }
  info(m: string, d?: Record<string, unknown>): void { this.log("info", m, d); }
  warn(m: string, d?: Record<string, unknown>): void { this.log("warn", m, d); }
  error(m: string, d?: Record<string, unknown>): void { this.log("error", m, d); }
}
