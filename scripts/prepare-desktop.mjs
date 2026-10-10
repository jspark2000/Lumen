import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { projectRoot, requireAppleSilicon, run, verifyNativeBinaries } from "./desktop-utils.mjs";
import { buildNative } from "./build-native.mjs";

export async function prepareDesktop() {
  requireAppleSilicon();
  await run(process.execPath, [join(projectRoot, "node_modules/next/dist/bin/next"), "build"], {
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  const staging = join(projectRoot, ".desktop");
  const server = join(staging, "server");
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  await buildNative();
  const standalone = join(projectRoot, ".next/standalone");
  await cp(standalone, server, {
    recursive: true,
    dereference: true,
    filter: (source) => {
      const path = relative(standalone, source);
      return !basename(source).startsWith(".env") &&
        !["dist", ".desktop", "test-results", "playwright-report", "tests"].some((name) => path === name || path.startsWith(`${name}/`));
    },
  });
  await cp(join(projectRoot, ".next/static"), join(server, ".next/static"), { recursive: true });
  await cp(join(projectRoot, "public"), join(server, "public"), { recursive: true });
  const binaries = await verifyNativeBinaries(server);
  console.log(`Verified ${binaries.length} standalone server binaries: arm64 only.`);

  // Reuse the app's existing vector icon at every macOS icon size.
  const iconset = join(staging, "Lumen.iconset");
  await mkdir(iconset);
  const svg = await readFile(join(projectRoot, "src/app/icon.svg"));
  for (const size of [16, 32, 128, 256, 512]) {
    await sharp(svg).resize(size, size).png().toFile(join(iconset, `icon_${size}x${size}.png`));
    await sharp(svg).resize(size * 2, size * 2).png().toFile(join(iconset, `icon_${size}x${size}@2x.png`));
  }
  await run("/usr/bin/iconutil", ["-c", "icns", iconset, "-o", join(staging, "icon.icns")]);
  console.log(`Desktop server ready: ${relative(projectRoot, server)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prepareDesktop();
}
