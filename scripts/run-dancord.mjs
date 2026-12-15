import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "build", "staging", "endcord", "dist", `Dancord-${process.platform}-${process.arch}`);
const executable = process.platform === "win32"
  ? join(output, "Dancord.exe")
  : process.platform === "linux"
    ? join(output, "dancord")
    : null;

if (!executable) {
  throw new Error(`Running the packaged Dancord app is not configured for ${process.platform}.`);
}
if (!existsSync(executable)) {
  throw new Error("Dancord is not built yet. Run `npm run build:dancord` first.");
}

const result = spawnSync(executable, process.argv.slice(2), { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
