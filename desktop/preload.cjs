const { contextBridge, ipcRenderer } = require("electron");

const settingsListeners = new Set();
let pendingSettings = false;
ipcRenderer.on("lumen:open-settings", () => {
  // The menu can recreate a closed reader before React has subscribed.
  pendingSettings = settingsListeners.size === 0;
  for (const listener of settingsListeners) listener();
});

// Fixed desktop capabilities and PDF operations; no paths or raw IPC API.
contextBridge.exposeInMainWorld("lumenDesktop", {
  platform: process.platform,
  setDetachedWindows: (enabled) => ipcRenderer.invoke("lumen:detached-windows", enabled),
  onOpenSettings: (listener) => {
    if (typeof listener !== "function") throw new TypeError("Expected a settings listener");
    settingsListeners.add(listener);
    if (pendingSettings) {
      pendingSettings = false;
      listener();
    }
    return () => { settingsListeners.delete(listener); };
  },
});
contextBridge.exposeInMainWorld("lumenNativePdf", {
  version: 1,
  engine: "coregraphics-vimage",
  open: (bytes) => ipcRenderer.invoke("lumen:pdf-open", bytes),
  capture: (token, request) => ipcRenderer.invoke("lumen:pdf-capture", token, request),
  close: (token) => ipcRenderer.invoke("lumen:pdf-close", token),
});

document.addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement;
  const updateTheme = () => ipcRenderer.send("lumen:window-theme", root.dataset.theme === "dark" ? "dark" : "light");
  new MutationObserver(updateTheme).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  updateTheme();
}, { once: true });
