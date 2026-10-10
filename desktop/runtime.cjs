const { execFile } = require("node:child_process");
const { createServer } = require("node:net");
const { homedir } = require("node:os");
const { join, delimiter } = require("node:path");
const { promisify } = require("node:util");
const run = promisify(execFile);

// Keep the origin stable: localStorage and IndexedDB are scoped to this port.
const HOST = "127.0.0.1";
const PORT = 43119;
const ORIGIN = `http://${HOST}:${PORT}`;

function assertAppleSilicon() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("Lumen 데스크톱 앱은 Apple Silicon Mac 전용입니다.");
}

async function shellPath() {
  const paths = [process.env.PATH || ""];
  try {
    // Finder launches omit shell setup, including Homebrew and nvm's Node/Codex.
    const marker = "__LUMEN_PATH__";
    const { stdout } = await run(
      "/bin/zsh",
      ["-ilc", `printf '\\n${marker}%s\\n' "$PATH"`],
      { timeout: 8000, maxBuffer: 64 * 1024 },
    );
    const value = stdout.split(marker).at(-1)?.split("\n")[0];
    if (stdout.includes(marker) && value) paths.push(value);
  } catch {
    // The app still starts if the user's shell configuration fails.
  }
  paths.push("/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin"));
  return [...new Set(paths.flatMap((value) => value.split(delimiter)).filter(Boolean))]
    .join(delimiter);
}

async function assertPortAvailable() {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", () => reject(new Error(
      `${PORT} 포트가 사용 중입니다. 해당 포트를 사용하는 프로그램을 종료한 뒤 Lumen을 다시 열어 주세요.`,
    )));
    probe.listen(PORT, HOST, () => probe.close(resolve));
  });
}

function isAppURL(value) {
  try { return new URL(value).origin === ORIGIN; } catch { return false; }
}

function isExternalURL(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

module.exports = { HOST, PORT, ORIGIN, assertAppleSilicon, shellPath, assertPortAvailable, isAppURL, isExternalURL };
