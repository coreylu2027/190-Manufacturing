// Starts the local stack, builds the app against it, and serves it. Playwright
// runs this as its web server; `npm run e2e:serve` runs it alone for hands-on testing.
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appEnv, APP_PORT, ensureStack } from "./support/stack.mts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NEXT = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));

ensureStack();
const env = { ...process.env, ...appEnv() };
if (!process.argv.includes("--no-build")) execFileSync(process.execPath, [NEXT, "build"], { cwd: ROOT, env, stdio: "inherit" });
const server = spawn(process.execPath, [NEXT, "start", "-p", String(APP_PORT)], { cwd: ROOT, env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill());
server.on("exit", (code) => process.exit(code ?? 0));
