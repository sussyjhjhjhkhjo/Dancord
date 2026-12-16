const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("node:path");

const DISCORD_URL = "https://discord.com/app";
const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "discord.gg",
  "discord.media"
]);

app.setName("Dancord");

function isDiscordUrl(value) {
  try {
    const url = new URL(value);
    const blob = url.protocol === "blob:";
    if (!blob && url.protocol !== "https:") return false;
    const hostname = blob ? new URL(url.origin).hostname : url.hostname;
    return [...DISCORD_HOSTS].some(host => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function openExternal(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "mailto:") {
      shell.openExternal(url.href);
    }
  } catch (error) {
    console.warn("Ignoring malformed external URL.", error);
  }
}

function secureWindow(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (!isDiscordUrl(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });
}

function createDiscordWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: "#202127",
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false
    }
  });

  secureWindow(window);
  window.once("ready-to-show", () => window.show());
  window.loadURL(DISCORD_URL);
  return window;
}

function createCatalogWindow() {
  const window = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 640,
    minHeight: 520,
    backgroundColor: "#17181d",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  window.loadFile(path.join(__dirname, "index.html"));
}

function installMenu() {
  const template = [
    {
      label: "Dancord",
      submenu: [
        { label: "Open Discord", click: () => createDiscordWindow() },
        { label: "Plugin directory", click: () => createCatalogWindow() },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "toggledevtools" }
      ]
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Dancord on GitHub",
          click: () => openExternal("https://github.com/NotGigachad100/Dancord")
        },
        {
          label: "Star Dancord on GitHub",
          click: () => openExternal("https://github.com/NotGigachad100/Dancord")
        },
        {
          label: "Discord Terms of Service",
          click: () => openExternal("https://discord.com/terms")
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  installMenu();
  createDiscordWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createDiscordWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
