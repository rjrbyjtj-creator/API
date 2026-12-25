import fs from "node:fs";

const serverPath = "/workspace/backend/src/server.ts";
let source = fs.readFileSync(serverPath, "utf8");

if (!source.includes('from "./live.js"')) {
  const importMarker = 'import { DESKTOP_TOOLS } from "./tools.js";';
  if (!source.includes(importMarker)) throw new Error("Could not locate backend tool import.");
  source = source.replace(
    importMarker,
    importMarker + '\nimport { registerLiveRoutes } from "./live.js";',
  );
}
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
