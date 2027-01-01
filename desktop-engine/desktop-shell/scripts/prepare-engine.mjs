import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const shellRoot = resolve(scriptsRoot, "..");
const engineRoot = resolve(shellRoot, "..");
const destination = join(shellRoot, "engine");

rmSync(destination, { recursive: true, force: true });
mkdirSync(destination, { recursive: true });
cpSync(join(engineRoot, "dist"), join(destination, "dist"), { recursive: true });
cpSync(join(engineRoot, "native"), join(destination, "native"), { recursive: true });
cpSync(join(engineRoot, ".env.example"), join(destination, ".env.example"));
console.log("Prepared REPLIC engine runtime for the desktop shell.");
