import fs from "node:fs";

const serverPath = "/workspace/backend/src/server.ts";
let source = fs.readFileSync(serverPath, "utf8");
source = source.replace('import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";', 'import { randomBytes, randomInt, randomUUID } from "node:crypto";');

if (!source.includes('from "./live.js"')) {
  const importMarker = 'import { DESKTOP_TOOLS } from "./tools.js";';
  if (!source.includes(importMarker)) throw new Error("Could not locate backend tool import.");
  source = source.replace(
    importMarker,
    importMarker + '\nimport { registerLiveRoutes } from "./live.js";',
  );
}

function replaceExactlyOnce(input, before, after, label) {
  const first = input.indexOf(before);
  if (first < 0 || input.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Expected exactly one ${label} source marker.`);
  }
  return input.slice(0, first) + after + input.slice(first + before.length);
}

// Authenticate the desktop agent with the same REPLIK account bearer token used
// by the signed-in workspace. Never trust a token merely because it is present.
source = replaceExactlyOnce(
  source,
  'const AGENT_SHARED_TOKEN = process.env.AGENT_SHARED_TOKEN || "";',
  'const REPLIK_AUTH_PROFILE_URL = process.env.REPLIK_AUTH_PROFILE_URL || "https://madar-jmy5.onrender.com/api/users/me";',
  "legacy shared-token configuration",
);

const oldUpgrade = `server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url || "/", \`http://\${request.headers.host || "localhost"}\`);
  if (url.pathname !== "/agent" || !AGENT_SHARED_TOKEN || !secureEqual(String(request.headers.authorization || "").replace(/^Bearer\\s+/i, ""), AGENT_SHARED_TOKEN)) {
    socket.write("HTTP/1.1 401 Unauthorized\\r\\n\\r\\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
});`;
const newUpgrade = `async function validateReplikAccountToken(token: string): Promise<boolean> {
  if (!token || token.length > 8192) return false;
  try {
    const response = await fetch(REPLIK_AUTH_PROFILE_URL, {
      method: "GET",
      headers: { Authorization: \`Bearer \${token}\`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch (error) {
    console.warn("REPLIK account-token validation failed:", error instanceof Error ? error.message : "request failed");
    return false;
  }
}

server.on("upgrade", async (request, socket, head) => {
  const url = new URL(request.url || "/", \`http://\${request.headers.host || "localhost"}\`);
  const token = String(request.headers.authorization || "").replace(/^Bearer\\s+/i, "").trim();
  if (url.pathname !== "/agent" || !(await validateReplikAccountToken(token))) {
    socket.write("HTTP/1.1 401 Unauthorized\\r\\nConnection: close\\r\\n\\r\\n");
    socket.destroy();
    return;
  }
  if (socket.destroyed) return;
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
});`;
source = replaceExactlyOnce(source, oldUpgrade, newUpgrade, "agent WebSocket authentication");

source = source.replace(
  'configured: { gemini: Boolean(GEMINI_API_KEY), agentAuth: Boolean(AGENT_SHARED_TOKEN) },',
  'configured: { gemini: Boolean(GEMINI_API_KEY), agentAuth: Boolean(REPLIK_AUTH_PROFILE_URL) },',
);
source = source.replace(
  '  if (!AGENT_SHARED_TOKEN) console.warn("AGENT_SHARED_TOKEN is missing.");',
  '  if (!REPLIK_AUTH_PROFILE_URL) console.warn("REPLIK_AUTH_PROFILE_URL is missing.");',
);
source = source.replace(
  'function secureEqual(a: string, b: string): boolean {\n  const left = Buffer.from(a);\n  const right = Buffer.from(b);\n  return left.length === right.length && timingSafeEqual(left, right);\n}\n\n',
  '',
);

if (!source.includes("registerLiveRoutes(app, requireSession, executeTool);")) {
  const routeMarker = 'app.post("/api/pair",';
  if (!source.includes(routeMarker)) throw new Error("Could not locate backend route insertion point.");
  source = source.replace(
    routeMarker,
    "registerLiveRoutes(app, requireSession, executeTool);\n\n" + routeMarker,
  );
}
if (!source.includes("liveVoiceRoute: true")) {
  source = source.replace(
    'service: "opencomputer-backend",',
    'service: "opencomputer-backend",\n  liveVoiceRoute: true,',
  );
}
fs.writeFileSync(serverPath, source);
