const { join } = require("node:path");

if (process.platform !== "darwin" || process.arch !== "arm64")
  throw new Error("The embedded server must run natively on Apple Silicon.");

let shuttingDown = false;
process.parentPort.on("message", async ({ data }) => {
  if (data?.type !== "shutdown" || shuttingDown) return;
  shuttingDown = true;
  globalThis.lumenCodexShuttingDown = true;
  // Detached Codex process groups must be stopped before the Node server exits.
  await Promise.allSettled(
    [...(globalThis.lumenCodexShutdownHandlers || [])].map((stop) => stop()),
  );
  process.emit("SIGTERM", "SIGTERM");
});

require(join(process.argv[2], "server.js"));
process.parentPort.postMessage({
  type: "runtime",
  arch: process.arch,
  node: process.versions.node,
  pid: process.pid,
});
