import { app, BrowserWindow, ipcMain, screen, shell } from "electron"
import { join } from "node:path"
import QRCode from "qrcode"
import { ensureFirewall, firewallOpen, MAIN_ACCESS } from "./firewall"
import { accessLinks, openLanAccess, refreshTailscaleAccess } from "./mobile"
import { installTailnet, loginTailnet, tailnetState, type TailnetState } from "./tailnet"

/**
 * Fenetre « Acces a distance » : comment parler a JARVIS depuis un telephone,
 * une tablette ou un autre ordinateur, par le navigateur.
 *
 * Elle montre ou en est l'utilisateur et le guide jusqu'au bout : a la maison
 * (liaison chiffree du reseau local) et partout (Tailscale : l'installer, s'y
 * connecter, puis scanner le code). Les liens portent la cle d'acces : ils ne
 * sont montres qu'ici, jamais transmis au modele ni dits a voix haute.
 */

export type AccessState = {
  /** Lien et code QR pour le reseau de la maison ; null tant qu'il n'est pas ouvert. */
  lan: { url: string; qr: string } | null
  /** Faux si le pare-feu de Windows bloque encore les autres appareils de la maison. */
  lanReachable: boolean
  tailnet: TailnetState
  /** Lien et code QR par Tailscale, une fois connecte. */
  remote: { url: string; qr: string } | null
}

/** Pages que la fenetre peut ouvrir dans le navigateur. */
const LINKS = new Set([
  "https://tailscale.com/download",
  "https://apps.apple.com/app/tailscale/id1470499037",
  "https://play.google.com/store/apps/details?id=com.tailscale.ipn",
  "https://login.tailscale.com/admin/machines"
])

const qr = (url: string) => QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" })

async function accessState(): Promise<AccessState> {
  const tailnet = await tailnetState().catch((): TailnetState => ({ step: "absent" }))
  // Tailscale vient d'etre installe ou connecte : JARVIS se met a l'ecouter sans redemarrer.
  if (tailnet.step === "ready") await refreshTailscaleAccess().catch(() => {})
  const links = accessLinks()
  return {
    lan: links.lan ? { url: links.lan, qr: await qr(links.lan) } : null,
    lanReachable: links.lan || links.tailscale ? await firewallOpen(MAIN_ACCESS).catch(() => false) : false,
    tailnet,
    remote: tailnet.step === "ready" && links.tailscale ? { url: links.tailscale, qr: await qr(links.tailscale) } : null
  }
}

let win: BrowserWindow | null = null
let wired = false

function wire() {
  if (wired) return
  wired = true
  ipcMain.handle("jarvis:access:state", () => accessState())
  ipcMain.handle("jarvis:access:lan", async () => {
    const open = await openLanAccess()
    // Windows demande ici a l'utilisateur d'autoriser JARVIS (reseaux prives, et appareils Tailscale).
    await ensureFirewall(MAIN_ACCESS)
    return open
  })
  ipcMain.handle("jarvis:access:install", () => installTailnet())
  ipcMain.handle("jarvis:access:login", async () => {
    const url = await loginTailnet()
    // La page de connexion de Tailscale : toujours chez Tailscale, en https.
    if (url && /^https:\/\/login\.tailscale\.com\//.test(url)) await shell.openExternal(url)
    return Boolean(url)
  })
  ipcMain.handle("jarvis:access:open", async (_event, url: string) => {
    if (LINKS.has(String(url))) await shell.openExternal(String(url))
  })
}

/** Ouvre (ou ramene au premier plan) la fenetre d'acces a distance. */
export function openAccessWindow(): void {
  wire()
  if (win && !win.isDestroyed()) {
    win.show()
    win.focus()
    return
  }
  // Meme regle que l'assistant : rendu 1:1 compense par le zoom, jamais plus grand que l'ecran.
  let scale = 1
  let area = { width: 1280, height: 720 }
  try {
    const display = screen.getPrimaryDisplay()
    scale = Math.max(1, display.scaleFactor || 1)
    area = display.workAreaSize
  } catch {
    /* reglage indisponible */
  }
  win = new BrowserWindow({
    width: Math.min(Math.round(820 * scale), area.width - 40),
    height: Math.min(Math.round(760 * scale), area.height - 40),
    center: true,
    resizable: false,
    show: false,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: "#03070c",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  const current = win
  current.once("ready-to-show", () => current.show())
  current.webContents.on("did-finish-load", () => {
    if (scale > 1) current.webContents.setZoomFactor(scale)
  })
  current.on("closed", () => {
    if (win === current) win = null
  })
  if (!app.isPackaged && process.env["ELECTRON_RENDERER_URL"]) void current.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/access.html`)
  else void current.loadFile(join(__dirname, "../renderer/access.html"))
}
