const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { isAppURL } = require("./runtime.cjs");

function validateCapture(value) {
  if (!value || ![value.page, value.width, value.height].every(Number.isInteger) ||
      value.page < 1 || value.width < 1 || value.width > 20000 || value.height < 1 || value.height > 20000)
    throw new Error("Invalid native PDF capture");
  const rect = value.rect;
  if (rect && (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
      rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
      rect.x + rect.width > 1.000001 || rect.y + rect.height > 1.000001))
    throw new Error("Invalid PDF crop");
  return { page: value.page, width: value.width, height: value.height,
    ...(rect ? { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } } : {}) };
}

function installNativeCapture({ ipcMain, binary, tempDirectory }) {
  const sessions = new Map();
  const stopping = new Set();
  let shuttingDown = false;
  function trusted(event) {
    if (shuttingDown || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isAppURL(event.senderFrame.url))
      throw new Error("Native PDF IPC sender rejected");
    return event.sender.id;
  }
  function owned(owner, token) {
    const session = typeof token === "string" && sessions.get(token);
    if (!session || session.owner !== owner || session.closed) throw new Error("Native PDF session unavailable");
    return session;
  }

  async function open(owner, bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 5 || bytes.byteLength > 100 * 1024 * 1024 ||
        !Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(1024, bytes.byteLength)).includes(Buffer.from("%PDF-")))
      throw new Error("Invalid native PDF data");
    // At most one PDF/helper per renderer, including registrations still in flight.
    const previous = [...sessions.values()].filter((session) => session.owner === owner);
    const token = randomUUID();
    const pending = new Map();
    const session = { owner, token, closed: false, pending, sequence: 0, child: undefined,
      directory: mkdtemp(join(tempDirectory, "lumen-native-")), stopping: undefined };
    sessions.set(token, session);
    session.stop = () => {
      if (session.stopping) return session.stopping;
      session.closed = true;
      sessions.delete(token);
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error("Native PDF capture stopped")); }
      pending.clear();
      session.stopping = (async () => {
        if (session.child?.pid && session.child.exitCode === null && session.child.signalCode === null) {
          const exit = new Promise((resolve) => session.child.once("exit", resolve));
          session.child.kill("SIGKILL");
          await exit;
        }
        const directory = await session.directory.catch(() => null);
        if (directory) await rm(directory, { recursive: true, force: true });
      })();
      stopping.add(session.stopping);
      void session.stopping.then(() => stopping.delete(session.stopping), () => stopping.delete(session.stopping));
      return session.stopping;
    };
    session.request = (request) => {
      if (session.closed || pending.size >= 4) return Promise.reject(new Error("Native PDF capture unavailable"));
      const id = ++session.sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { void session.stop(); }, 60000);
        pending.set(id, { resolve, reject, timer });
        session.child.stdin.write(JSON.stringify({ ...request, id }) + "\n", (error) => {
          if (error) void session.stop();
        });
      });
    };
    try {
      await Promise.all(previous.map((session) => session.stop()));
      const directory = await session.directory;
      if (session.closed || shuttingDown) throw new Error("Native PDF registration cancelled");
      const file = join(directory, "paper.pdf");
      await writeFile(file, bytes, { mode: 0o600 });
      if (session.closed || shuttingDown) throw new Error("Native PDF registration cancelled");
      const child = spawn(binary, [file], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } });
      session.child = child;
      child.stdin.on("error", () => { void session.stop(); });
      child.stderr.resume();
      child.once("error", () => { void session.stop(); });
      child.once("exit", () => { void session.stop(); });
      const ready = new Promise((resolve, reject) => {
        pending.set(0, { resolve, reject, timer: setTimeout(() => { void session.stop(); }, 15000) });
      });
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        buffer += chunk;
        if (buffer.length > 16 * 1024 * 1024) { void session.stop(); return; }
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          try {
            const result = JSON.parse(line);
            const id = result.ready ? 0 : result.id;
            const request = pending.get(id);
            if (!request) { if (result.error) void session.stop(); continue; }
            pending.delete(id); clearTimeout(request.timer);
            if (result.error) request.reject(new Error(result.error));
            else request.resolve(result);
          } catch { void session.stop(); }
        }
      });
      await ready;
      if (session.closed) throw new Error("Native PDF registration cancelled");
      return token;
    } catch (error) {
      await session.stop();
      throw error;
    }
  }
  async function closeOwner(owner) {
    await Promise.all([...sessions.values()].filter((session) => session.owner === owner).map((session) => session.stop()));
  }
  ipcMain.handle("lumen:pdf-open", (event, bytes) => open(trusted(event), bytes));
  ipcMain.handle("lumen:pdf-capture", (event, token, request) => owned(trusted(event), token).request(validateCapture(request)));
  ipcMain.handle("lumen:pdf-close", async (event, token) => {
    const owner = trusted(event);
    const session = sessions.get(token);
    if (session?.owner === owner) await session.stop();
  });
  return {
    closeOwner,
    async shutdown() {
      shuttingDown = true;
      const active = [...sessions.values()].map((session) => session.stop());
      await Promise.all([...active, ...stopping]);
    },
  };
}

module.exports = { installNativeCapture, validateCapture };
