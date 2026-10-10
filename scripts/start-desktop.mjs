import electron from "electron";
import { join } from "node:path";
import { projectRoot, requireAppleSilicon, run } from "./desktop-utils.mjs";

requireAppleSilicon();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
await run(electron, [join(projectRoot, "desktop")], { env });
