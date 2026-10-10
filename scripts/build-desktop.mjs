import { join } from "node:path";
import { prepareDesktop } from "./prepare-desktop.mjs";
import { projectRoot, run, verifyNativeBinaries } from "./desktop-utils.mjs";

await prepareDesktop();
await run(process.execPath, [join(projectRoot, "scripts/verify-native.mjs")]);
await run(process.execPath, [
  join(projectRoot, "node_modules/electron-builder/out/cli/cli.js"),
  "--config", "electron-builder.config.cjs", "--mac", "--arm64", "--publish", "never",
], { env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } });
const bundle = join(projectRoot, "dist/mac-arm64/Lumen.app");
const binaries = await verifyNativeBinaries(bundle);
await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
console.log(`Built Lumen.app with ${binaries.length} verified arm64 binaries and a valid ad-hoc signature.`);
