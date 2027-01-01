/**
 * Desktop UI transport: one JSON object per line over the pipes of the process that spawned the
 * engine. There is no port or named pipe for any other process or web page to connect to.
 * Protocol: docs/en/IPC.md.
 */
import type { Readable, Writable } from "node:stream";
import { isRecord, ReplicError, toReplicError } from "../core/errors.js";
import { VERSION } from "../core/engine.js";
import type { EngineFacade } from "./engine-facade.js";

export const IPC_PROTOCOL = 1;
const MAX_LINE = 64 * 1024;
const MAX_IN_FLIGHT = 16;

type Params = Record<string, unknown>;
interface Method { params: Record<string, (value: unknown) => boolean>; run(facade: EngineFacade, params: Params): unknown }

const pairingCode = (v: unknown): boolean => typeof v === "string" && /^\d{6}$/.test(v);
const text = (max: number) => (v: unknown): boolean => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const minutes = (v: unknown): boolean => typeof v === "number" && v > 0 && v <= 30;
const flag = (v: unknown): boolean => typeof v === "boolean";
const monitorIndex = (v: unknown): boolean => v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 16);
const none = (run: (facade: EngineFacade) => unknown): Method => ({ params: {}, run });

/** The complete allowlist. Anything not listed here cannot be asked of the engine. */
const METHODS: Record<string, Method> = {
  "status": none((f) => f.status()),
  "backend.status": none((f) => f.backendStatus()),
  "engine.start": none((f) => f.start()),
  "engine.stop": none((f) => f.stop()),
  "engine.emergency_stop": none((f) => f.panic()),
  "screen.capture": none((f) => f.captureScreen()),
  "tools.cancel": none((f) => f.cancelTools()),
  "tools.list": none((f) => f.listTools()),
  "tools.setEnabled": { params: { name: text(64), enabled: flag }, run: (f, p) => f.setToolEnabled(p.name as string, p.enabled as boolean) },
  "pair": { params: { code: pairingCode }, run: (f, p) => f.pair(p.code as string) },
  "pairing.request": none((f) => f.requestPairingCode()),
  "chat.send": { params: { text: text(12_000) }, run: async (f, p) => ({ reply: await f.chat(p.text as string) }) },
  "chat.cancel": none((f) => ({ cancelled: f.cancelChat() })),
  "chat.reset": none((f) => f.resetChat()),
  "live.start": none((f) => f.startLive()),
  "live.stop": none((f) => f.stopLive()),
  "live.mute": { params: { muted: flag }, run: (f, p) => f.setMuted(p.muted as boolean) },
  "live.silence": none((f) => f.silence()),
  "permissions.grantScreen": { params: { minutes }, run: (f, p) => f.grantScreen(p.minutes as number) },
  "permissions.grantMouse": { params: { minutes }, run: (f, p) => f.grantMouse(p.minutes as number) },
  "permissions.revokeScreen": none((f) => f.revokeScreen()),
  "permissions.revokeMouse": none((f) => f.revokeMouse()),
  "permissions.revoke": none((f) => f.revoke()),
  "monitors.list": none((f) => f.monitors()),
  "monitors.select": { params: { index: monitorIndex }, run: (f, p) => f.selectMonitor(p.index as number | null) },
  "panic": none((f) => f.panic()),
};

function parse(line: string): { id: string | number; method: string; params: Params } | null {
  let data: unknown;
  try { data = JSON.parse(line); } catch { return null; }
  if (!isRecord(data) || Object.keys(data).some((k) => k !== "id" && k !== "method" && k !== "params")) return null;
  const { id, method, params = {} } = data;
  const validId = (typeof id === "string" && id.length >= 1 && id.length <= 64) || Number.isSafeInteger(id);
  return validId && typeof method === "string" && isRecord(params) ? { id: id as string | number, method, params } : null;
}

/** Serves until the UI goes away or breaks the protocol; resolves with the reason. */
export function serveIpc(facade: EngineFacade, input: Readable, output: Writable): Promise<string> {
  const inFlight = new Set<string | number>();
  const write = (message: object): void => { if (!output.destroyed && !output.writableEnded) output.write(JSON.stringify(message) + "\n"); };
  const fail = (id: string | number | null, error: unknown): void => {
    const failure = toReplicError(error);
    write({ type: "response", id, ok: false, error: { code: failure.code, message: failure.message.slice(0, 300) } });
  };

  async function handle(line: string): Promise<void> {
    const request = parse(line);
    if (!request) return fail(null, new ReplicError("INVALID_INPUT", "Malformed request"));
    const { id, method: name, params } = request;
    const method = Object.hasOwn(METHODS, name) ? METHODS[name] : undefined;
    if (!method) return fail(id, new ReplicError("INVALID_INPUT", "Unknown method"));
    const expected = Object.entries(method.params);
    if (Object.keys(params).length !== expected.length || !expected.every(([key, valid]) => valid(params[key])))
      return fail(id, new ReplicError("INVALID_INPUT", `Invalid parameters for ${name}`));
    if (inFlight.has(id)) return fail(id, new ReplicError("INVALID_INPUT", "This request id is already in use"));
    if (inFlight.size >= MAX_IN_FLIGHT && !["panic", "engine.emergency_stop", "chat.cancel", "tools.cancel"].includes(name)) return fail(id, new ReplicError("BUSY", "Too many requests in progress"));
    inFlight.add(id);
    try { write({ type: "response", id, ok: true, result: (await method.run(facade, params)) ?? null }); }
    catch (error) { fail(id, error); }
    finally { inFlight.delete(id); }
  }

  return new Promise((resolve) => {
    let buffer = "";
    let open = true;
    const unsubscribe = facade.subscribe((event) => write({ type: "event", ...event }));
    const close = (reason: string): void => {
      if (!open) return;
      open = false;
      unsubscribe();
      input.pause();
      resolve(reason);
    };
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      buffer += chunk;
      for (let end = buffer.indexOf("\n"); open && end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (line.length > MAX_LINE) return close("oversized message");
        // Not awaited: "chat.cancel" and "panic" must get through while a request is running.
        if (line.trim()) void handle(line);
      }
      if (buffer.length > MAX_LINE) close("oversized message");
    });
    input.on("end", () => close("ui disconnected"));
    input.on("close", () => close("ui disconnected"));
    input.on("error", () => close("input failed"));
    output.on("error", () => close("output failed"));
    write({ type: "hello", protocol: IPC_PROTOCOL, version: VERSION });
  });
}
