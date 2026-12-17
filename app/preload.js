const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("sky", {
  on: (name, fn) => {
    if (["ui", "mark", "clear", "theme"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "resize",
        "stop",
        "hide",
        "quit",
        "result",
        "audio",
        "command",
        "warm",
        "forget",
        "trayIcon",
      ].includes(name)
    )
      ipc.send(name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "voice",
        "save",
        "settings",
        "checkUpdates",
        "automaticUpdates",
        "startAtLogin",
        "pointerMode",
        "theme",
        "account",
        "claudePlan",
        "routerModels",
        "gatewayModels",
        "localModels",
        "localSetup",
        "localGuide",
        "checkWhisper",
        "permissions",
        "testScreen",
        "getKey",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
