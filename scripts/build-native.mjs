import { access, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { projectRoot, requireAppleSilicon, run, verifyNativeBinaries } from "./desktop-utils.mjs";

export async function buildNative() {
  requireAppleSilicon();
  const directory = join(projectRoot, ".desktop/native");
  await mkdir(directory, { recursive: true });
  const exec = promisify(execFile);
  const { stdout: developer } = await exec("/usr/bin/xcode-select", ["-p"]);
  // xcrun may pick a newer beta SDK incompatible with the CLT Swift compiler.
  // Prefer the active toolchain's default SDK symlink; allow an explicit override.
  let sdk = process.env.LUMEN_MACOS_SDK || join(developer.trim(), "SDKs/MacOSX.sdk");
  try { await access(sdk); }
  catch { sdk = (await exec("/usr/bin/xcrun", ["--show-sdk-path"])).stdout.trim(); }
  await run("/usr/bin/xcrun", ["swiftc", "-sdk", sdk, "-O", "-whole-module-optimization", "-target", "arm64-apple-macos13.0",
    join(projectRoot, "desktop/native/PdfCapture.swift"), "-o", join(directory, "lumen-pdf-capture")]);
  await run("/usr/bin/codesign", ["--force", "--sign", "-", join(directory, "lumen-pdf-capture")]);
  await verifyNativeBinaries(directory);
  console.log("Swift Core Graphics/vImage helper built for arm64/macOS 13+.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildNative();
