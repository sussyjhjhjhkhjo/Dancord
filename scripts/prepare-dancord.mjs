import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const endcordSource = join(root, "vendor", "endcord");
const desktopSource = join(root, "vendor", "endcord-desktop");
const staging = join(root, "build", "staging", "endcord");

for (const source of [endcordSource, desktopSource]) {
  if (!existsSync(join(source, ".git"))) {
    throw new Error(`Missing upstream submodule at ${source}. Run git submodule update --init --recursive.`);
  }
}

rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });

cpSync(endcordSource, staging, {
  recursive: true,
  filter: source => {
    const parts = relative(endcordSource, source).split(sep);
    return !parts.some(part => part === ".git" || part === "node_modules") && parts[0] !== "dist";
  }
});

for (const directory of ["desktop", "scripts", "src", "assets", "test"]) {
  cpSync(join(desktopSource, directory), join(staging, directory), { recursive: true, force: true });
}

const replaceRequired = (file, replacements) => {
  const path = join(staging, file);
  let contents = readFileSync(path, "utf8");
  for (const [before, after] of replacements) {
    if (!contents.includes(before)) {
      throw new Error(`Expected upstream text was not found in ${file}: ${before}`);
    }
    contents = contents.replaceAll(before, after);
  }
  writeFileSync(path, contents);
};

replaceRequired("desktop/src/common.ts", [
  ['export const APP_ID = "com.endcord.desktop";', 'export const APP_ID = "org.dancord.client";']
]);

replaceRequired("desktop/src/icon.ts", [
  ["// The app's icon: the EC logo, or Discord's for those who'd rather see that (Endcord's settings, Endcord Desktop only).", "// Dancord uses the supplied custom icon in the app, taskbar, tray and shortcuts."],
  ['export const APP_ICONS = ["endcord", "discord"] as const;', 'export const APP_ICONS = ["dancord"] as const;'],
  [': "endcord";', ': "dancord";'],
  ['const name = icon === "discord" ? "icon-discord" : "icon";', 'const name = "icon";'],
  ['relaunchDisplayName: "Endcord Desktop"', 'relaunchDisplayName: "Dancord"']
]);

replaceRequired("desktop/src/settings.ts", [
  ['/** The app\'s icon: "endcord" or "discord" (desktop/src/icon.ts) */', '/** The Dancord app icon (desktop/src/icon.ts). */'],
  ['icon: "endcord"', 'icon: "dancord"']
]);

replaceRequired("desktop/src/strings.ts", [
  ["Endcord", "Dancord"]
]);

replaceRequired("desktop/src/shortcut.ts", [
  ["Endcord Desktop", "Dancord"],
  ['description: "Endcord"', 'description: "Dancord"']
]);

replaceRequired("desktop/src/tray.ts", [
  ['tray.setToolTip("Endcord")', 'tray.setToolTip("Dancord")']
]);

replaceRequired("desktop/src/main.ts", [
  ['join(USER_DATA, "Endcord")', 'join(USER_DATA, "Dancord")'],
  ["// Applies at once: windows, tray, taskbar and the shortcuts. The exe's own icon stays the EC logo", "// Applies the selected Dancord icon to windows, the tray, taskbar and shortcuts."]
]);

replaceRequired("desktop/app.json", [
  ['"version": "1.0.0"', '"version": "0.2.0"']
]);

replaceRequired("scripts/build/buildDesktopApp.mjs", [
  ["// Electron and, on Windows, rcedit (which gives the exe Endcord's icon and name) come from their GitHub releases,", "// Electron and, on Windows, rcedit (which gives the exe Dancord's icon and name) come from their GitHub releases,"],
  ['EndcordDesktop-${target}', 'Dancord-${target}'],
  ['join(out, "EndcordDesktop.exe")', 'join(out, "Dancord.exe")'],
  ['join(out, "endcord-desktop")', 'join(out, "dancord")'],
  ['FileDescription: "Endcord"', 'FileDescription: "Dancord"'],
  ['ProductName: "Endcord Desktop"', 'ProductName: "Dancord"'],
  ['CompanyName: "Endcord"', 'CompanyName: "Dancord"'],
  ['LegalCopyright: "Endcord: GPL-3.0-or-later. Electron: MIT"', 'LegalCopyright: "Dancord, based on Endcord: GPL-3.0-or-later. Electron: MIT"'],
  ['OriginalFilename: "EndcordDesktop.exe"', 'OriginalFilename: "Dancord.exe"'],
  ['InternalName: "EndcordDesktop"', 'InternalName: "Dancord"'],
  ['name: "endcord-desktop", productName: "Endcord Desktop"', 'name: "dancord", productName: "Dancord"'],
  ['join(out, "EndcordDesktopTrim.exe")', 'join(out, "DancordTrim.exe")'],
  ['copyFileSync(join(ROOT, "assets", "desktop_icon_discord.ico"), join(app, "icon-discord.ico"));', '// Dancord ships one app icon.'],
  ['copyFileSync(join(ROOT, "assets", "desktop_icon_discord.png"), join(app, "icon-discord.png"));', ''],
  ["// The EC logo with the panda; the installer keeps app_icon.ico", "// Dancord's supplied app icon; the installer icon remains unchanged."]
]);

replaceRequired("src/components/settings/tabs/endcord/index.tsx", [
  ['<Group title="Endcord Desktop">', '<Group title="Dancord">'],
  ['<Row title={t("App icon")} description={t("On the taskbar, in the tray and on the shortcuts. The app\'s file keeps the Endcord logo.")} wide>', '<Row title={t("App icon")} description="Dancord uses the same custom icon in the app, taskbar, tray and shortcuts." wide>'],
  ['options={[{ label: t("Endcord logo"), value: "endcord" }, { label: t("Discord logo"), value: "discord" }]}', 'options={[{ label: "Dancord", value: "dancord" }]}']
]);

replaceRequired("src/plugins/_core/supportHelper.tsx", [
  ["Endcord Desktop", "Dancord"]
]);

replaceRequired("src/plugins/_core/settings.tsx", [
  ["Endcord Desktop", "Dancord"]
]);

replaceRequired("src/plugins/_core/desktopWindow.endcordDesktop.ts", [
  ["Endcord Desktop", "Dancord"]
]);

replaceRequired("src/plugins/_core/deferredDevices.endcordDesktop.ts", [
  ["Endcord Desktop", "Dancord"]
]);

replaceRequired("test/desktop.mjs", [
  ['appId === "com.endcord.desktop"', 'appId === "org.dancord.client"'],
  ["// The app's icon: the EC logo, or Discord's", "// Dancord's supplied icon is the only app icon"],
  ['check("the window starts with the EC logo",', 'check("the window starts with the Dancord icon",'],
  ['Endcord\'s settings can read which', 'Dancord settings can read which'],
  ['await state.ipc.EndcordDesktopGetIcon({ senderFrame: DISCORD_FRAME }) === "endcord"', 'await state.ipc.EndcordDesktopGetIcon({ senderFrame: DISCORD_FRAME }) === "dancord"'],
  [`await state.ipc.EndcordDesktopSetIcon({ senderFrame: DISCORD_FRAME }, "discord");
check("picking Discord's changes the window, the taskbar and the tray at once", iconName(win.icon).startsWith("icon-discord.") && iconName(state.trays[0].icon).startsWith("icon-discord.") && (process.platform !== "win32" || iconName(win.appDetails.appIconPath) === "icon-discord.ico"), [win.icon, state.trays[0].icon]);
check("and is kept", JSON.parse(readFileSync(join(DATA, "desktop-settings.json"), "utf8")).icon === "discord");
await state.ipc.EndcordDesktopSetIcon({ senderFrame: DISCORD_FRAME }, "endcord");
check("and back", iconName(win.icon).startsWith("icon.") && iconName(state.trays[0].icon).startsWith("icon."));`, `check("the supplied Dancord icon remains selected", await state.ipc.EndcordDesktopGetIcon({ senderFrame: DISCORD_FRAME }) === "dancord" && iconName(win.icon).startsWith("icon."));`]
]);

const userPlugins = join(root, "dancord-userplugins");
if (existsSync(userPlugins)) {
  cpSync(userPlugins, join(staging, "src", "userplugins"), { recursive: true, force: true });
}

const iconPath = join(root, "build", "icon.ico");
const icon = readFileSync(iconPath);
const iconPng = readFileSync(join(root, "build", "icon.png"));
if (iconPng.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
  throw new Error("build/icon.png must be a PNG image for Dancord's desktop assets.");
}
writeFileSync(join(staging, "assets", "desktop_icon.ico"), icon);
writeFileSync(join(staging, "assets", "desktop_icon.png"), iconPng);

console.log(`Prepared Endcord runtime at ${staging}`);
