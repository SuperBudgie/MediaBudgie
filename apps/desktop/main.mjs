import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { Workspace } from "../../dist/packages/core/src/index.js";
import { DesktopHost } from "../../dist/packages/desktop/src/host.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const page = pathToFileURL(path.join(root, "apps/desktop/index.html")).href;
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      width: 1380,
      height: 890,
      minWidth: 760,
      minHeight: 540,
      title: "MediaBudgie",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(root, "apps/desktop/preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const web = win.webContents;
    // A normal reload would bypass the close-time draft flush.
    web.on("before-input-event", (event, input) => {
      if (input.key === "F5" || ((input.control || input.meta) && input.key.toLowerCase() === "r"))
        event.preventDefault();
    });
    web.setWindowOpenHandler(() => ({ action: "deny" }));
    web.on("will-navigate", (e) => e.preventDefault());
    web.session.setPermissionRequestHandler((_web, _permission, reply) => reply(false));
    let host;
    async function connect(dir, create) {
      const workspace = create
        ? await Workspace.create(dir, path.basename(dir))
        : await Workspace.open(dir);
      const next = new DesktopHost(workspace, path.join(root, "agents"), (delta) => {
        if (host === next && !web.isDestroyed()) web.send("delta", delta);
      });
      const index = await next.handle({ op: "index" });
      await host?.close();
      host = next;
      return index;
    }
    let startupError;
    const initial = process.argv.find((arg) => arg.startsWith("--workspace="));
    if (initial) {
      try {
        await connect(initial.slice(12), false);
      } catch (error) {
        startupError = error.message;
      }
    }
    ipcMain.handle("desk", async (event, r) => {
      if (
        event.sender !== web ||
        event.senderFrame !== web.mainFrame ||
        event.senderFrame.url !== page
      )
        throw Error("Invalid window");
      if (r.op === "choose" || r.op === "import") {
        const asset = r.op === "import";
        const { filePaths } = await dialog.showOpenDialog(win, {
          title: asset ? "Import asset" : r.create ? "Choose an empty folder" : "Open workspace",
          properties: asset ? ["openFile"] : ["openDirectory", "createDirectory"],
        });
        if (!filePaths.length) return null;
        return asset ? host.importAsset(filePaths[0]) : connect(filePaths[0], r.create);
      }
      if (r.op === "initial") {
        if (startupError) throw Error(startupError);
        return host?.handle({ op: "index" });
      }
      if (!host) throw Error("Open a workspace first");
      return host.handle(r);
    });
    let closing = false;
    win.on("close", (e) => {
      if (closing) return;
      e.preventDefault();
      web.send("closing");
    });
    ipcMain.on("closed-safely", async (event) => {
      if (event.sender !== web || event.senderFrame !== web.mainFrame) return;
      closing = true;
      try {
        await host?.close();
      } finally {
        win.destroy();
        app.quit();
      }
    });
    web.on("render-process-gone", () => app.exit(1));
    await win.loadURL(page);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
