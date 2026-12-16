/**
 * Runs the relay and the Vite dev server side by side, with prefixed output. Vite proxies /rpc
 * to the relay, so the page talks to one origin in development as it does in production.
 * Ctrl+C stops both; if either exits, the other is stopped too.
 *
 *   npm run dev
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const processes: [string, string[]][] = [
  ["relay", ["--env-file-if-exists=.env", "server/main.ts"]],
  ["web", ["node_modules/vite/bin/vite.js"]],
];

const children: ChildProcess[] = [];
let stopping = false;

function stopAll(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500).unref();
}

for (const [name, args] of processes) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream! }).on("line", (line) => console.info(`[${name}] ${line}`));
  }
  child.on("exit", (code) => {
    console.info(`[${name}] exited with code ${code ?? "null"}`);
    stopAll(code ?? 1);
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
