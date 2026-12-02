import { app, Menu, nativeImage, Tray } from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Identity } from "./tls"
import { startUpdater } from "./updater"

/**
 * Role « connecteur » : ce PC n'affiche pas JARVIS, il se laisse piloter par un
 * JARVIS principal (ouvrir une application, capture d'ecran, lecture, etat).
 *
 * C'est le meme programme que JARVIS, lance sans fenetre : il fait tourner
 * l'agent (agent/agent.js) avec son propre moteur (Electron en mode Node, donc
 * aucun Node a installer), le relance s'il s'arrete, demarre avec Windows et
 * reste visible dans la zone de notification, d'ou on peut le quitter.
 */

const DATA = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
const AGENT_DIR = join(DATA, "Jarvis", "agent")
const AGENT_PORT = 8778

/** L'agent livre avec l'application (installee, ou depuis les sources). */
function bundledAgent(): string {
  const packaged = join(process.resourcesPath ?? "", "agent", "agent.js")
  return existsSync(packaged) ? packaged : join(app.getAppPath(), "agent", "agent.js")
}

/**
 * Prepare l'agent sur ce PC apres l'appairage : sa copie de travail et sa
 * configuration, avec la cle remise par le JARVIS principal.
 */
export async function installConnector(agentToken: string, own: Identity): Promise<void> {
  await mkdir(AGENT_DIR, { recursive: true })
  await copyFile(bundledAgent(), join(AGENT_DIR, "agent.js"))
  // Liaison chiffree de l'agent : le certificat de ce poste, que le principal a retenu.
  await writeFile(join(AGENT_DIR, "tls-cert.pem"), own.cert, "utf8")
  await writeFile(join(AGENT_DIR, "tls-key.pem"), own.key, { encoding: "utf8", mode: 0o600 })
  await writeFile(
    join(AGENT_DIR, "agent-config.json"),
    JSON.stringify(
      {
        token: agentToken,
        port: AGENT_PORT,
        // Appaire sur le reseau local : l'agent ecoute sur toutes les interfaces.
        lan: true,
        // Sujet d'alerte de secours : aleatoire et propre a ce PC, jamais partage.
        topic: `jarvis-${randomBytes(12).toString("hex")}`,
        relay: null,
        camera: "",
        actionDisarm: null,
        games: []
      },
      null,
      2
    ),
    "utf8"
  )
}

/** Petite icone (anneau cyan) dessinee ici : aucun fichier image a livrer. */
function trayIcon() {
  const size = 32
  const pixels = Buffer.alloc(size * size * 4)
  const center = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - center, y - center)
      // Anneau exterieur, et coeur plein au centre.
      const ring = Math.max(0, 1 - Math.abs(d - 11.5) / 2.2)
      const core = Math.max(0, 1 - d / 5)
      const alpha = Math.min(1, ring + core)
      const i = (y * size + x) * 4
      pixels[i] = 255 // bleu
      pixels[i + 1] = 224 // vert
      pixels[i + 2] = 53 // rouge
      pixels[i + 3] = Math.round(alpha * 255)
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size })
}

let tray: Tray | null = null
let child: ChildProcess | null = null
let quitting = false

function startAgent() {
  if (quitting) return
  child = spawn(process.execPath, [join(AGENT_DIR, "agent.js")], {
    cwd: AGENT_DIR,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
    stdio: "ignore"
  })
  child.on("exit", (code) => {
    child = null
    // Code 3 : un autre agent tourne deja sur ce PC, inutile d'insister.
    if (quitting || code === 3) return
    setTimeout(startAgent, 10_000)
  })
  child.on("error", () => {
    child = null
    if (!quitting) setTimeout(startAgent, 10_000)
  })
}

/** Lance le connecteur : agent en fond, icone dans la zone de notification. */
export async function runConnector(): Promise<void> {
  if (!existsSync(join(AGENT_DIR, "agent-config.json"))) {
    throw new Error("connecteur non appaire")
  }
  // A jour avec la version installee de l'application.
  await copyFile(bundledAgent(), join(AGENT_DIR, "agent.js")).catch(() => {})

  // Le connecteur doit etre la quand on en a besoin : il demarre avec Windows.
  // (JARVIS_NO_AUTOSTART=1 : essais, sans rien inscrire au demarrage de Windows.)
  if (app.isPackaged && process.env.JARVIS_NO_AUTOSTART !== "1") app.setLoginItemSettings({ openAtLogin: true })

  tray = new Tray(trayIcon())
  tray.setToolTip("JARVIS - connecteur actif sur ce PC")
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "JARVIS - connecteur actif", enabled: false },
      { label: "Ce PC peut être piloté par votre JARVIS principal.", enabled: false },
      { type: "separator" },
      {
        label: "Quitter le connecteur",
        click: () => {
          quitting = true
          child?.kill()
          app.quit()
        }
      }
    ])
  )
  app.on("before-quit", () => {
    quitting = true
    child?.kill()
  })
  startAgent()
  // Le connecteur se met a jour seul lui aussi, sans rien afficher.
  startUpdater(() => {})
}
