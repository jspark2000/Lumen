const { app, BrowserWindow, dialog, ipcMain, Menu, MenuItem, nativeTheme, screen, shell, utilityProcess } = require("electron");
const { existsSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { HOST, PORT, ORIGIN, assertAppleSilicon, shellPath, assertPortAvailable, isAppURL, isExternalURL } = require("./runtime.cjs");
const { installNativeCapture } = require("./native-capture.cjs");
const { installPanelWindows } = require("./panel-windows.cjs");

app.setName("Lumen");
nativeTheme.themeSource = "light";
const dataDirectory = app.commandLine.getSwitchValue("user-data-dir");
app.setPath("userData", dataDirectory ? resolve(dataDirectory) : join(app.getPath("appData"), "Lumen"));
const configurePanels = installPanelWindows({ ipcMain, screen, shell, directory: app.getPath("userData") });
const nativeCapture = installNativeCapture({
  ipcMain,
  binary: app.isPackaged ? join(process.resourcesPath, "native/lumen-pdf-capture") : resolve(__dirname, "../.desktop/native/lumen-pdf-capture"),
  tempDirectory: app.getPath("temp"),
});

let server;
let window;
let quitting = false;
let shutdownComplete = false;
let nativeShutdownComplete = false;
let serverReady;

ipcMain.on("lumen:window-theme", (event, theme) => {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
      !isAppURL(event.senderFrame.url) || (theme !== "light" && theme !== "dark")) return;
  const current = BrowserWindow.fromWebContents(event.sender);
  if (!current || current.isDestroyed()) return;
  nativeTheme.themeSource = theme;
  current.setBackgroundColor(theme === "dark" ? "#282828" : "#ffffff");
});

async function startServer() {
  assertAppleSilicon();
  const directory = app.isPackaged
    ? join(process.resourcesPath, "server")
    : resolve(__dirname, "../.desktop/server");
  if (!existsSync(join(directory, "server.js")))
    throw new Error("앱 서버가 없습니다. npm run desktop:prepare를 먼저 실행해 주세요.");
  await assertPortAvailable();
  const env = {
    ...process.env,
    NODE_ENV: "production",
    HOSTNAME: HOST,
    PORT: String(PORT),
    PATH: await shellPath(),
    NEXT_TELEMETRY_DISABLED: "1",
  };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NEXT_MANUAL_SIG_HANDLE;
  server = utilityProcess.fork(join(__dirname, "server.cjs"), [directory], {
    cwd: directory,
    env,
    stdio: "pipe",
    serviceName: "Lumen Server",
  });
  let exited = false;
  let runtime;
  let output = "";
  const record = (chunk) => { output = (output + chunk.toString()).slice(-4000); };
  server.stdout.on("data", record);
  server.stderr.on("data", (chunk) => { record(chunk); process.stderr.write(chunk); });
  server.on("message", (message) => {
    if (message.type === "runtime") runtime = message;
  });
  server.once("exit", () => {
    exited = true;
    if (!quitting && window) {
      dialog.showErrorBox("Lumen 서버 종료", "앱 서버가 종료되었습니다. Lumen을 다시 실행해 주세요.");
      app.quit();
    }
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (exited) throw new Error(`앱 서버를 시작할 수 없습니다.\n${output}`);
    try {
      if (runtime?.arch === "arm64") {
        const response = await fetch(ORIGIN, { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        if (response.ok) return;
      }
    } catch { /* Wait for the local server to listen. */ }
    await delay(150);
  }
  throw new Error(`앱 서버 시작 시간이 초과되었습니다.\n${output}`);
}

async function openWindow() {
  await serverReady;
  if (quitting) return;
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = new BrowserWindow({
    title: "Lumen",
    width: 1440,
    height: 1000,
    minWidth: 800,
    minHeight: 600,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#282828" : "#ffffff",
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 12, y: 7 },
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: join(__dirname, "preload.cjs") },
  });
  const current = window;
  const panelWindow = configurePanels(current);
  current.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) void nativeCapture.closeOwner(current.webContents.id);
  });
  const contentsId = current.webContents.id;
  current.webContents.once("destroyed", () => { void nativeCapture.closeOwner(contentsId); });
  const session = current.webContents.session;
  session.setPermissionRequestHandler((contents, permission, callback) => {
    callback(permission === "clipboard-sanitized-write" && isAppURL(contents.getURL()));
  });
  session.setPermissionCheckHandler((contents, permission) =>
    permission === "clipboard-sanitized-write" && !!contents && isAppURL(contents.getURL()),
  );
  session.webRequest.onHeadersReceived({ urls: [`${ORIGIN}/*`] }, (details, callback) => {
    callback({ responseHeaders: {
      ...details.responseHeaders,
      "Content-Security-Policy": [
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'self'",
      ],
    } });
  });
  current.webContents.setWindowOpenHandler((details) => {
    const panel = panelWindow(details);
    if (panel) return panel;
    const { url } = details;
    if (isExternalURL(url)) void shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  current.webContents.on("will-navigate", (event, url) => {
    if (isAppURL(url)) return;
    event.preventDefault();
    if (isExternalURL(url)) void shell.openExternal(url).catch(() => {});
  });
  current.once("ready-to-show", () => current.show());
  current.once("closed", () => { if (window === current) window = null; });
  await current.loadURL(ORIGIN);
}

async function openSettings() {
  await openWindow();
  if (window && !window.isDestroyed()) {
    window.webContents.send("lumen:open-settings");
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { void openWindow().catch(failStartup); });
  app.whenReady().then(() => {
    const menu = Menu.buildFromTemplate([
      { role: "appMenu" },
      { label: "파일", submenu: [{ role: "close" }] },
      { role: "editMenu" },
      { label: "보기", submenu: [{ role: "reload" }, { role: "togglefullscreen" }, ...(!app.isPackaged ? [{ role: "toggleDevTools" }] : [])] },
      { role: "windowMenu" },
    ]);
    // Keep the standard macOS app menu, with Settings between About and Services.
    menu.items[0].submenu.insert(1, new MenuItem({ type: "separator" }));
    menu.items[0].submenu.insert(2, new MenuItem({
      id: "lumen-settings",
      label: "설정…",
      accelerator: "Command+,",
      click: () => { void openSettings().catch(failStartup); },
    }));
    Menu.setApplicationMenu(menu);
    serverReady = startServer();
    return openWindow();
  }).catch(failStartup);
  app.on("activate", () => { if (serverReady) void openWindow().catch(failStartup); });
}

function failStartup(error) {
  console.error(error.stack || error.message);
  if (quitting) { app.quit(); return; }
  void dialog.showMessageBox({
    type: "error",
    title: "Lumen을 열 수 없습니다",
    message: error.message,
  }).finally(() => app.quit());
}

// macOS keeps the app menu available after the last reader window is closed.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (shutdownComplete || !server?.pid) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  // Destroying the renderer aborts active API streams before stopping the server.
  for (const current of BrowserWindow.getAllWindows()) current.destroy();
  const pid = server.pid;
  const timeout = setTimeout(() => {
    try { process.kill(pid, "SIGKILL"); } catch { /* Already exited. */ }
  }, 5000);
  server.once("exit", () => {
    clearTimeout(timeout);
    shutdownComplete = true;
    app.quit();
  });
  void nativeCapture.shutdown().finally(() => server.postMessage({ type: "shutdown" }));
});

app.on("will-quit", (event) => {
  if (nativeShutdownComplete) return;
  event.preventDefault();
  void nativeCapture.shutdown().finally(() => {
    nativeShutdownComplete = true;
    app.quit();
  });
});
