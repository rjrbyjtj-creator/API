/** Hard local rules. No approval dialog and no model request can lift them. */
import type { KeyStroke, WindowInfo } from "../computer/types.js";
import { ReplicError } from "../core/errors.js";

const PROTECTED_PROCESSES = new Set([
  "cmd", "powershell", "pwsh", "powershell_ise", "windowsterminal", "wt", "conhost", "openconsole", "bash", "wsl",
  "ubuntu", "mintty", "git-bash", "alacritty", "wezterm-gui", "conemu64", "regedit", "mmc", "taskmgr",
  "searchhost", "searchapp", "startmenuexperiencehost", "credentialuibroker",
]);
const PROTECTED_CLASSES = new Set(["consolewindowclass", "cascadia_hosting_window_class"]);

/** Terminals, registry tools and launchers: typing there would be arbitrary command execution. */
export function isProtectedWindow(w: WindowInfo): boolean {
  const name = w.process.toLowerCase().replace(/\.exe$/, "");
  const runDialog = name === "explorer" && w.className === "#32770" && /^(run|اجرا)$/i.test(w.title.trim());
  return PROTECTED_PROCESSES.has(name) || PROTECTED_CLASSES.has(w.className.toLowerCase()) || runDialog;
}

/** The Live audio window, approval dialog and registered REPLIC UI process are never model targets. */
export function isOwnWindow(w: WindowInfo, ownProcesses: ReadonlySet<number> = new Set()): boolean {
  if (ownProcesses.has(w.pid)) return true;
  const name = w.process.toLowerCase().replace(/\.exe$/, "");
  return ((name === "msedge" || name === "chrome") && w.title.startsWith("REPLIC Live"))
    || (name === "powershell" && w.title.startsWith("REPLIC - "));
}

const PASSWORD_FIELD_KEYS = new Set(["tab", "escape", "enter", "left", "right", "up", "down", "home", "end"]);
/** True when a key combo (as labelled by checkKeyCombo) cannot change or paste into a password field. */
export function isSafeInPasswordField(label: string): boolean {
  const parts = label.split("+");
  return PASSWORD_FIELD_KEYS.has(parts.pop()!) && parts.every((modifier) => modifier === "shift");
}

/** Screen-derived text is untrusted: one line, no control or bidi-override characters, bounded. ZWNJ is kept. */
export function cleanLabel(raw: string, max = 60): string {
  return raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069"]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

const NAMED: Record<string, [number, boolean]> = {
  enter: [0x0d, false], escape: [0x1b, false], tab: [0x09, false], backspace: [0x08, false], space: [0x20, false],
  delete: [0x2e, true], left: [0x25, true], up: [0x26, true], right: [0x27, true], down: [0x28, true],
  home: [0x24, true], end: [0x23, true], pageup: [0x21, true], pagedown: [0x22, true],
};
const MODIFIERS: Record<string, number> = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10 };

function keyStroke(key: string): KeyStroke {
  const named = Object.hasOwn(NAMED, key) ? NAMED[key] : undefined;
  if (named) return { vk: named[0], extended: named[1] };
  if (/^[a-z0-9]$/.test(key)) return { vk: key.toUpperCase().charCodeAt(0), extended: false };
  const f = /^f([1-9]|1[0-2])$/.exec(key);
  if (f) return { vk: 0x6f + Number(f[1]), extended: false };
  throw new ReplicError("BLOCKED", `Key is not allowed: ${key.slice(0, 20)}`);
}

export function checkKeyCombo(key: string, modifiers: string[]): { key: KeyStroke; modifiers: KeyStroke[]; label: string } {
  const main = key.trim().toLowerCase();
  const mods = [...new Set(modifiers.map((m) => {
    const name = m.trim().toLowerCase();
    if (!Object.hasOwn(MODIFIERS, name)) throw new ReplicError("BLOCKED", `Modifier is not allowed: ${name.slice(0, 20)}`);
    return name === "control" ? "ctrl" : name;
  }))];
  const has = (m: string): boolean => mods.includes(m);
  const blocked =
    (main === "delete" && has("shift")) || // permanent delete
    (has("ctrl") && has("alt")) ||         // secure attention / custom launch shortcuts
    (main === "escape" && has("ctrl"));    // Start menu, Task Manager
  if (blocked) throw new ReplicError("BLOCKED", "This key combination is restricted");
  return { key: keyStroke(main), modifiers: mods.map((m) => ({ vk: MODIFIERS[m]!, extended: false })), label: [...mods, main].join("+") };
}

export function checkUrl(raw: string): string {
  if (raw.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(raw)) throw new ReplicError("BLOCKED", "URL contains forbidden characters or is too long");
  let url: URL;
  try { url = new URL(raw); } catch { throw new ReplicError("INVALID_INPUT", "Invalid URL"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ReplicError("BLOCKED", "Only http and https URLs are allowed");
  if (url.username || url.password) throw new ReplicError("BLOCKED", "URLs with embedded credentials are not allowed");
  return url.toString();
}

/** Keeps Persian ZWNJ/RLM; rejects control codes and bidi overrides that would disguise the approval text. */
export function checkText(raw: string): string {
  const text = raw.replace(/\r\n?/g, "\n");
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text)) throw new ReplicError("BLOCKED", "Text contains control or bidi-override characters");
  return text;
}
