/**
 * Environment for child processes (PowerShell helper, audio browser): an allowlist, not a denylist.
 * The engine's own secrets and anything else in the user's environment (API keys, tokens, proxy
 * credentials) never reach them, or the programs they start.
 */
const ALLOWED = new Set([
  // Windows
  "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "TEMP", "TMP", "OS",
  "USERPROFILE", "USERNAME", "USERDOMAIN", "HOMEDRIVE", "HOMEPATH", "COMPUTERNAME", "LOGONSERVER", "SESSIONNAME",
  "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "ALLUSERSPROFILE", "PUBLIC",
  "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMMONPROGRAMW6432",
  "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "PSMODULEPATH",
  // Development hosts (browser window and PowerShell 7 outside Windows)
  "HOME", "LANG", "LC_ALL", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS",
]);

export function childEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // Windows variable names are case-insensitive ("Path" and "PATH" are the same variable).
  return Object.fromEntries(Object.entries(source).filter(([name]) => ALLOWED.has(name.toUpperCase())));
}

/** Backwards-compatible name used by the earlier 0.2.0 hardening checkpoint. */
export const childProcessEnvironment = childEnv;
