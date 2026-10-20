const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { isAppURL, isExternalURL } = require("./runtime.cjs");

const PANELS = {
  "lumen-assistant": { title: "Lumen · AI 도우미", width: 480, height: 840 },
  "lumen-explanation": { title: "Lumen · 설명", width: 540, height: 760 },
};

function visibleBounds(saved, workArea, defaults) {
  const valid = saved && ["x", "y", "width", "height"].every(k => Number.isFinite(saved[k]));
  const width = Math.min(workArea.width, Math.max(360, valid ? saved.width : defaults.width));
  const height = Math.min(workArea.height, Math.max(320, valid ? saved.height : defaults.height));
  return {
    width, height,
    x: Math.max(workArea.x, Math.min(valid ? saved.x : workArea.x + 40, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(valid ? saved.y : workArea.y + 40, workArea.y + workArea.height - height)),
  };
}

function installPanelWindows({ ipcMain, screen, shell, directory }) {
  const owners = new Map();
  const file = join(directory, "panel-windows.json");
  let saved = {};
  try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { /* First launch. */ }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
  ipcMain.handle("lumen:detached-windows", (event, enabled) => {
    const owner = owners.get(event.sender.id);
    if (process.platform !== "darwin" || !owner || typeof enabled !== "boolean" ||
        event.senderFrame !== event.sender.mainFrame || !isAppURL(event.senderFrame.url)) return false;
    owner.enabled = enabled;
    return enabled;
  });
  return function configure(main) {
    const owner = { enabled: false, children: new Map() };
    const id = main.webContents.id;
    owners.set(id, owner);
    const closeChildren = () => {
      for (const child of owner.children.values()) if (!child.isDestroyed()) child.close();
    };
    main.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) { owner.enabled = false; closeChildren(); }
    });
    main.once("closed", () => { closeChildren(); owners.delete(id); });
    main.webContents.on("did-create-window", (child, { frameName }) => {
      if (!Object.hasOwn(PANELS, frameName)) return;
      owner.children.set(frameName, child);
      child.webContents.setWindowOpenHandler(({ url }) => {
        if (isExternalURL(url)) void shell.openExternal(url).catch(() => {});
        return { action: "deny" };
      });
      child.webContents.on("will-navigate", (event, url) => {
        event.preventDefault();
        if (isExternalURL(url)) void shell.openExternal(url).catch(() => {});
      });
      // A portal window has no independent application to reload.
      child.webContents.on("before-input-event", (event, input) => {
        if ((input.meta || input.control) && input.key.toLowerCase() === "r") event.preventDefault();
      });
      const remember = () => {
        if (!child.isDestroyed() && !child.isMinimized() && !child.isFullScreen()) {
          saved[frameName] = child.getNormalBounds();
          try { writeFileSync(file, JSON.stringify(saved)); } catch { /* Geometry is optional. */ }
        }
      };
      // Renderer window.close() can destroy a child without the native close
      // event. Persist geometry while it is alive, including programmatic moves.
      let timer;
      const changed = () => { clearTimeout(timer); timer = setTimeout(remember, 150); };
      child.on("move", changed);
      child.on("resize", changed);
      child.on("close", remember);
      child.once("closed", () => { clearTimeout(timer); owner.children.delete(frameName); });
      remember();
    });
    return ({ url, frameName }) => {
      if (url !== "about:blank" || !owner.enabled || !Object.hasOwn(PANELS, frameName)) return undefined;
      const previous = owner.children.get(frameName);
      if (previous && !previous.isDestroyed()) { previous.show(); previous.focus(); return { action: "deny" }; }
      const defaults = PANELS[frameName], bounds = saved[frameName];
      const displays = screen.getAllDisplays();
      const mainDisplay = screen.getDisplayMatching(main.getBounds());
      const visible = bounds && displays.find(({ workArea: r }) =>
        bounds.x < r.x + r.width && bounds.x + bounds.width > r.x &&
        bounds.y < r.y + r.height && bounds.y + bounds.height > r.y);
      const display = visible || displays.find(d => d.id !== mainDisplay.id) || mainDisplay;
      return {
        action: "allow", outlivesOpener: false,
        overrideBrowserWindowOptions: {
          ...visibleBounds(bounds, display.workArea, defaults),
          title: defaults.title, minWidth: 360, minHeight: 320,
          titleBarStyle: "default", autoHideMenuBar: true,
          backgroundColor: "#ffffff", fullscreenable: true,
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
        },
      };
    };
  };
}

module.exports = { installPanelWindows, visibleBounds };
