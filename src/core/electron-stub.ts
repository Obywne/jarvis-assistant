/**
 * Remplace Electron dans le coeur sans ecran : les rares modules qui
 * l'importent (pointage, zone) y sont inactifs. Tout appel reel a une
 * fonction d'affichage echoue proprement, sans arreter le coeur.
 */
const nope = (): never => {
  throw new Error("fonction d'affichage indisponible sur le coeur (aucun ecran)")
}

export const app = {
  getPath: () => process.env.APPDATA ?? ".",
  getAppMetrics: () => [] as { pid: number }[],
  whenReady: () => Promise.resolve(),
  on: () => undefined,
  quit: () => undefined
}
export class BrowserWindow {
  constructor() {
    nope()
  }
  static getAllWindows() {
    return []
  }
}
export const screen = {
  getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
  getCursorScreenPoint: () => ({ x: 0, y: 0 })
}
export const ipcMain = { handle: () => undefined, on: () => undefined }
export const shell = { openExternal: nope, showItemInFolder: nope }
export const dialog = { showSaveDialog: nope }
export const globalShortcut = { register: () => false, unregisterAll: () => undefined }
export const powerMonitor = { getSystemIdleTime: () => 0, on: () => undefined }
export const powerSaveBlocker = { start: () => 0 }
export const Menu = { setApplicationMenu: () => undefined }
export const desktopCapturer = { getSources: async () => [] }
export const clipboard = { readText: () => "", writeText: () => undefined }
export const nativeImage = { createFromBuffer: nope }
export const session = { defaultSession: { setPermissionRequestHandler: () => undefined } }
export const systemPreferences = {}
export default { app, BrowserWindow, screen, ipcMain, shell, dialog, globalShortcut, powerMonitor }
