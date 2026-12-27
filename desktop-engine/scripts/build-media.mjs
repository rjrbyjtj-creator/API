import { copyFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";
mkdirSync("dist/web", { recursive: true });
await build({ entryPoints: ["web/media-host.ts"], bundle: true, platform: "browser", format: "esm", target: "es2022", minify: true, legalComments: "eof", outfile: "dist/web/media-host.js" });
copyFileSync("web/media-host.html", "dist/web/media-host.html");
