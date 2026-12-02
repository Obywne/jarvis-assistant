import { app, BrowserWindow, ipcMain, screen, shell } from "electron"
import { existsSync, statSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"
import { configExists, patchConfig } from "../core/config"
import type { VoiceEngine, VoicePatch } from "../shared/types"
import { BRAIN_ARCHIVE, BRAIN_ARCHIVE_BYTES, ensureBrainInstalled } from "./brain"
import { installConnector } from "./connector"
import { discoverMains, pairWith } from "./pairing"
import { identity } from "./tls"
import { earsReady, ensureEars, frenchRecognizer } from "./prereq"
import { setVoiceSettings, testVoice, voiceState } from "./tts"

/**
 * Premiere mise en route. Tant que l'utilisateur n'a pas termine (ou passe)
 * l'assistant, JARVIS ne demarre pas : il affiche un assistant guide en quatre
 * etapes (vous, la voix, le cerveau, l'installation), qui ecrit la config et
 * les cles sur ce PC, installe le cerveau sous les yeux de l'utilisateur, puis
 * relance l'application en mode normal.
 */

export type SetupVoice = {
  engine?: VoiceEngine
  /** Profil de la voix standard (Edge). */
  preset?: string
  fishKey?: string
  /** Identifiant de la voix Fish choisie. */
  fishModel?: string
  elevenKey?: string
}

export type SetupPayload = {
  name?: string
  title?: string
  voice?: SetupVoice
  /** L'utilisateur veut relier son abonnement Claude au premier demarrage. */
  claude?: boolean
}

/** Faut-il montrer l'assistant ? Oui tant qu'aucune config n'existe. */
export function needsSetup(): boolean {
  return !configExists()
}

function dataDir(): string {
  const base = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
  return join(base, "Jarvis")
}

/** Marqueur : relier l'abonnement Claude une fois le cerveau installe. */
const claudeFlag = () => join(dataDir(), "claude-a-relier")

export function claudePending(): boolean {
  return existsSync(claudeFlag())
}

export async function clearClaudePending(): Promise<void> {
  await rm(claudeFlag(), { force: true }).catch(() => {})
}

const text = (value: unknown) => String(value ?? "").trim()

/** Reglages de voix de l'assistant, traduits pour le moteur de voix. */
function voicePatch(voice: SetupVoice | undefined): VoicePatch {
  const engine: VoiceEngine = voice?.engine === "fish" || voice?.engine === "eleven" ? voice.engine : "edge"
  const patch: VoicePatch = { engine }
  if (text(voice?.preset)) patch.preset = text(voice?.preset)
  // Une cle vide ne doit pas effacer une cle deja enregistree : on ne l'envoie pas.
  if (text(voice?.fishKey)) patch.fishKey = text(voice?.fishKey)
  if (text(voice?.fishModel)) patch.fishModel = text(voice?.fishModel)
  if (text(voice?.elevenKey)) patch.elevenKey = text(voice?.elevenKey)
  return patch
}

/** Ecrit la config et les reglages saisis dans l'assistant. */
async function applySetup(payload: SetupPayload): Promise<void> {
  const name = text(payload.name)
  const title = text(payload.title) || "monsieur"

  // Config principale : proprietaire. Le fichier est cree, donc l'assistant
  // ne reviendra plus, meme si l'utilisateur a tout laisse vide (« passer »).
  patchConfig({ owner: { name, title, email: "" } })
  await mkdir(dataDir(), { recursive: true })
  await setVoiceSettings(voicePatch(payload.voice))

  // Le cerveau repond sans compte (modeles gratuits). Relier un abonnement
  // Claude est facultatif : fait au premier demarrage, une fois le cerveau installe.
  if (payload.claude === true) await writeFile(claudeFlag(), "1", "utf8")
  else await clearClaudePending()
}

/** Prenom propose : le nom de session Windows, mis en forme. */
function suggestedName(): string {
  try {
    const raw = userInfo().username.split(/[\s._-]/)[0] ?? ""
    return /^[a-zA-ZÀ-ÿ]{2,20}$/.test(raw) ? raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase() : ""
  } catch {
    return ""
  }
}

const SAMPLE = "Bonjour. Tous les systèmes sont opérationnels. À votre service."

/**
 * Ouvre l'assistant. La promesse se resout quand l'utilisateur lance JARVIS ;
 * l'application est alors relancee pour repartir proprement en mode normal.
 */
export function runSetup(preloadPath: string, load: (win: BrowserWindow) => void): Promise<void> {
  return new Promise((resolve) => {
    // L'app rend en 1:1 (voir index.ts) : on compense l'echelle de l'ecran par
    // le zoom, et la fenetre ne depasse jamais la zone utile (petits ecrans).
    let scale = 1
    let area = { width: 1280, height: 720 }
    try {
      const display = screen.getPrimaryDisplay()
      scale = Math.max(1, display.scaleFactor || 1)
      area = display.workAreaSize
    } catch {
      /* reglage indisponible */
    }
    const win = new BrowserWindow({
      width: Math.min(Math.round(880 * scale), area.width - 40),
      height: Math.min(Math.round(700 * scale), area.height - 40),
      center: true,
      resizable: false,
      show: false,
      frame: false,
      backgroundColor: "#03070c",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    win.once("ready-to-show", () => win.show())
    win.webContents.on("did-finish-load", () => {
      if (scale > 1) win.webContents.setZoomFactor(scale)
    })

    const channels = ["init", "voiceTest", "open", "save", "discover", "pair", "check", "install", "launch"].map((c) => `jarvis:setup:${c}`)
    let saved = false
    let launching = false
    win.on("closed", () => {
      for (const channel of channels) ipcMain.removeHandler(channel)
      // Fermee sans lancer : on quitte. Si la config est deja ecrite, JARVIS
      // demarrera normalement la prochaine fois ; sinon l'assistant reviendra.
      if (!launching) app.quit()
    })

    const send = (payload: { task: "brain" | "ears"; message: string; percent: number | null; done?: "ok" | "fail" }) => {
      if (!win.isDestroyed()) win.webContents.send("jarvis:setup:progress", payload)
    }

    ipcMain.handle("jarvis:setup:init", async () => {
      const state = await voiceState()
      return { name: suggestedName(), presets: state.presets, fishVoices: state.fishVoices, hasFish: state.hasFish, hasEleven: state.hasEleven }
    })

    // Essai d'une voix : on enregistre les reglages proposes, puis on synthetise
    // une phrase avec CE moteur, sans repli, pour dire franchement si la cle marche.
    ipcMain.handle("jarvis:setup:voiceTest", async (_event, voice: SetupVoice) => {
      const patch = voicePatch(voice)
      const engine = patch.engine as VoiceEngine
      if (engine === "fish" && !patch.fishKey && !(await voiceState()).hasFish) return { ok: false, error: "Collez d'abord votre clé Fish Audio." }
      if (engine === "eleven" && !patch.elevenKey && !(await voiceState()).hasEleven) return { ok: false, error: "Collez d'abord votre clé ElevenLabs." }
      await setVoiceSettings(patch)
      const audio = await testVoice(engine, SAMPLE)
      if (audio) return { ok: true, audio }
      return {
        ok: false,
        error:
          engine === "edge"
            ? "Voix indisponible pour le moment : vérifiez la connexion internet."
            : "Clé refusée, ou service injoignable. Vérifiez la clé et la connexion internet."
      }
    })

    // Les liens d'aide (obtenir une cle) s'ouvrent dans le navigateur.
    // Seules exceptions : deux pages des reglages de Windows (micro, langue).
    const SETTINGS = ["ms-settings:privacy-microphone", "ms-settings:regionlanguage", "ms-settings:sound"]
    ipcMain.handle("jarvis:setup:open", async (_event, url: string) => {
      const target = String(url ?? "")
      if (/^https:\/\//i.test(target) || SETTINGS.includes(target)) await shell.openExternal(target)
    })

    ipcMain.handle("jarvis:setup:save", async (_event, payload: SetupPayload) => {
      await applySetup(payload && typeof payload === "object" ? payload : {})
      saved = true
      return true
    })

    // Rejoindre un JARVIS existant : recherche sur le reseau local, puis appairage par code.
    ipcMain.handle("jarvis:setup:discover", async () => discoverMains().catch(() => []))

    ipcMain.handle("jarvis:setup:pair", async (_event, ask: { address?: string; code?: string; role?: string }) => {
      const role = ask?.role === "connector" ? "connector" : "client"
      // Un connecteur ecoutera a son tour : il remet son certificat au principal, qui n'acceptera que lui.
      const own = role === "connector" ? await identity() : null
      const answer = await pairWith(text(ask?.address), text(ask?.code), role, own?.cert)
      if (!answer.ok) return answer
      await mkdir(dataDir(), { recursive: true })
      if (role === "connector") {
        if (!answer.agentToken) return { ok: false, error: "Le JARVIS principal n'a pas remis la clé du connecteur. Mettez-le à jour." }
        await installConnector(answer.agentToken, own!)
        patchConfig({ role: "connector", network: { lan: true } })
      } else {
        if (!answer.token) return { ok: false, error: "Le JARVIS principal n'a pas remis de clé. Mettez-le à jour." }
        // Poste client : l'adresse du principal et sa cle (voir core-link.ts).
        await writeFile(join(dataDir(), "core.json"), JSON.stringify({ url: answer.url, token: answer.token, cert: answer.cert }, null, 2), "utf8")
        patchConfig({ role: "client" })
      }
      saved = true
      return { ok: true, name: answer.name }
    })

    // Verifications sans telechargement : reconnaissance vocale de Windows en francais.
    ipcMain.handle("jarvis:setup:check", async () => ({ recognizerFr: await frenchRecognizer().catch(() => false) }))

    // Installation des prerequis sous les yeux de l'utilisateur, l'un apres
    // l'autre : le cerveau, puis l'oreille. Chacun annonce sa progression.
    ipcMain.handle("jarvis:setup:install", async (_event, options?: { brain?: boolean }) => {
      // Un poste client n'a pas de cerveau a lui : seulement l'oreille.
      if (options?.brain === false) {
        let heard = false
        try {
          heard = earsReady() || (await ensureEars((next, percent) => send({ task: "ears", message: next, percent })))
        } catch {
          heard = false
        }
        send({ task: "ears", message: heard ? "Installée." : "Remise à plus tard. Je réessaierai seul au prochain démarrage.", percent: heard ? 100 : null, done: heard ? "ok" : "fail" })
        return { ok: true, brain: true, ears: heard }
      }

      // 1. Le cerveau (taille du fichier en cours de telechargement, relevee deux fois par seconde).
      let message = "Préparation..."
      const timer = setInterval(() => {
        let percent: number | null = null
        try {
          percent = Math.min(97, Math.round((statSync(BRAIN_ARCHIVE).size / BRAIN_ARCHIVE_BYTES) * 100))
        } catch {
          /* pas (ou plus) de telechargement en cours */
        }
        send({ task: "brain", message, percent })
      }, 500)
      let brain = false
      try {
        brain = Boolean(
          await ensureBrainInstalled((next) => {
            message = next
            send({ task: "brain", message, percent: null })
          })
        )
      } catch {
        brain = false
      } finally {
        clearInterval(timer)
      }
      send({ task: "brain", message: brain ? "Installé." : "Remis à plus tard (connexion internet ?). Je réessaierai seul.", percent: brain ? 100 : null, done: brain ? "ok" : "fail" })

      // 2. L'oreille (reconnaissance de la parole).
      let ears = false
      try {
        ears = earsReady() || (await ensureEars((next, percent) => send({ task: "ears", message: next, percent })))
      } catch {
        ears = false
      }
      send({ task: "ears", message: ears ? "Installée." : "Remise à plus tard. Je réessaierai seul au prochain démarrage.", percent: ears ? 100 : null, done: ears ? "ok" : "fail" })

      return { ok: brain, brain, ears }
    })

    ipcMain.handle("jarvis:setup:launch", async () => {
      if (!saved) await applySetup({})
      launching = true
      resolve()
      setTimeout(() => {
        if (!win.isDestroyed()) win.close()
        app.relaunch()
        app.exit(0)
      }, 250)
      return true
    })

    load(win)
  })
}
