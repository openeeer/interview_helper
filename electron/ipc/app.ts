import { app, clipboard, ipcMain } from "electron";

import { checkForUpdates, getAppVersion, getUpdaterStatus } from "../updater";
import { isTrustedOrigin } from "../security/origin";

/** App lifecycle IPC: quit + relaunch + updater.
 *
 *  Relaunch is needed after macOS Screen Recording permission changes
 *  because TCC state is cached per-process until the next launch. */
export function registerAppIpc(): void {
  ipcMain.handle("app-quit", () => {
    app.quit();
  });

  ipcMain.handle("app-relaunch", () => {
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle("updater:get-version", () => getAppVersion());

  ipcMain.handle("updater:get-status", () => getUpdaterStatus());

  ipcMain.handle("updater:check", () => checkForUpdates());

  ipcMain.handle("clipboard:write-text", (event, text: unknown) => {
    const origin = event.senderFrame?.url || event.sender.getURL() || "";
    if (!isTrustedOrigin(origin) || typeof text !== "string") return false;

    // Prevent a compromised renderer from sending an unbounded IPC payload.
    if (text.length > 2_000_000) return false;
    clipboard.writeText(text);
    return true;
  });
}
