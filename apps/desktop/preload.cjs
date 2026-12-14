const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desk", {
  ask: (request) => ipcRenderer.invoke("desk", request),
  delta: (callback) => ipcRenderer.on("delta", (_, chunk) => callback(chunk)),
  closing: (callback) => ipcRenderer.on("closing", () => callback()),
  quit: () => ipcRenderer.send("closed-safely"),
});
