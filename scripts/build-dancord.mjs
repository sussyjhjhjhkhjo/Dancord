import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = resolve(root, "build", "staging", "endcord");

function run(command, args, cwd = staging) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
}

run(process.execPath, [resolve(root, "scripts", "prepare-dancord.mjs")], root);
run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["build", "--standalone", "--disable-updater"]);
run(process.execPath, ["scripts/build/buildDesktopApp.mjs"]);
