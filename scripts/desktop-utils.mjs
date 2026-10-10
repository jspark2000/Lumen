import { spawn, execFile } from "node:child_process";
import { open, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const exec = promisify(execFile);

export function requireAppleSilicon() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("Run this build on an Apple Silicon Mac with an arm64 Node.js installation.");
}

export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: "inherit",
      ...options,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal || code}).`));
    });
  });
}

export async function verifyNativeBinaries(directory) {
  const binaries = [];
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) { await visit(path); continue; }
      if (!entry.isFile()) continue;
      const file = await open(path, "r");
      let magic;
      try {
        const buffer = Buffer.alloc(4);
        await file.read(buffer, 0, 4, 0);
        magic = buffer.toString("hex");
      } finally { await file.close(); }
      if (!["cffaedfe", "cefaedfe", "feedfacf", "feedface", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"].includes(magic)) continue;
      const { stdout } = await exec("/usr/bin/lipo", ["-archs", path]);
      const arch = stdout.trim();
      if (arch !== "arm64") throw new Error(`Non-arm64 binary in app: ${relative(directory, path)} (${arch})`);
      binaries.push({ path: relative(directory, path), arch });
    }
  }
  await visit(directory);
  if (!binaries.length) throw new Error(`No native binaries found in ${directory}.`);
  return binaries;
}
