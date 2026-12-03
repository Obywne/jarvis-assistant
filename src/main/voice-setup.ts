import { BrowserWindow, ipcMain, screen, shell, app } from "electron"
import { join } from "node:path"
import type { VoiceEngine, VoicePatch } from "../shared/types"
import { currentVoiceSettings, setVoiceSettings, testVoice, voiceState } from "./tts"

/**
 * Reglage guide de la voix : utilise par l'assistant de premier demarrage et
 * par la fenetre « Ma voix », ouverte a tout moment (« Jarvis, regle ta voix »).
 *
 * La voix de JARVIS est une voix francaise grave de la bibliotheque de Fish
 * Audio, avec un reglage precis (profil, debit, profondeur) : c'est ce reglage,
 * applique ici, qui lui donne son caractere. Elle demande une cle Fish Audio,
 * gratuite ; la fenetre accompagne l'utilisateur pour l'obtenir, puis l'essaie
 * avec lui.
 */

export type VoiceChoice = {
  engine?: VoiceEngine
  /** Profil de la voix standard (Edge). */
  preset?: string
  fishKey?: string
  /** Identifiant de la voix Fish choisie. */
  fishModel?: string
  elevenKey?: string
  /** Identifiant de la voix ElevenLabs choisie. */
  elevenVoice?: string
}

/** Le reglage qui fait la voix de JARVIS : profil grave, debit pose, timbre descendu. */
const JARVIS_TUNING = { preset: "grave", rate: -10, depth: 0.94 } as const

const text = (value: unknown) => String(value ?? "").trim()

/** Choix de l'utilisateur, traduit pour le moteur de voix. */
export function voicePatch(voice: VoiceChoice | undefined): VoicePatch {
  const engine: VoiceEngine = voice?.engine === "fish" || voice?.engine === "eleven" ? voice.engine : "edge"
  const patch: VoicePatch = { engine }
  if (engine === "fish") {
    // La voix de JARVIS vient avec son reglage, toujours le meme.
    patch.preset = JARVIS_TUNING.preset
    patch.rate = JARVIS_TUNING.rate
    patch.depth = JARVIS_TUNING.depth
  } else if (text(voice?.preset)) {
    patch.preset = text(voice?.preset)
  }
  // Une cle vide ne doit pas effacer une cle deja enregistree : on ne l'envoie pas.
  if (text(voice?.fishKey)) patch.fishKey = text(voice?.fishKey)
  if (text(voice?.fishModel)) patch.fishModel = text(voice?.fishModel)
  if (text(voice?.elevenKey)) patch.elevenKey = text(voice?.elevenKey)
  if (text(voice?.elevenVoice)) patch.elevenVoice = text(voice?.elevenVoice)
  return patch
}

const SAMPLE = "Bonjour. Tous les systèmes sont opérationnels. À votre service."

export type VoiceTry = { ok: true; audio: string } | { ok: false; error: string }

/**
 * Essaie une voix : enregistre le choix, puis synthetise une phrase avec CE
 * moteur, sans repli sur un autre, pour dire franchement si la cle marche. En
 * cas d'echec, le moteur qui servait jusque-la est remis en place.
 */
export async function tryVoice(voice: VoiceChoice | undefined): Promise<VoiceTry> {
  const patch = voicePatch(voice)
  const engine = patch.engine as VoiceEngine
  const before = await voiceState()
  const keys = await currentVoiceSettings()
  if (engine === "fish" && !patch.fishKey && !before.hasFish) return { ok: false, error: "Collez d'abord votre clé Fish Audio." }
  if (engine === "eleven" && !patch.elevenKey && !before.hasEleven) return { ok: false, error: "Collez d'abord votre clé ElevenLabs." }
  await setVoiceSettings(patch)
  const audio = await testVoice(engine, SAMPLE)
  if (audio) return { ok: true, audio }
  // Echec : on revient au moteur d'avant, et une cle qui vient d'etre refusee
  // n'est pas gardee (la precedente, s'il y en avait une, est remise).
  await setVoiceSettings({
    engine: before.enginePref,
    ...(patch.fishKey ? { fishKey: keys.fishKey } : {}),
    ...(patch.elevenKey ? { elevenKey: keys.elevenKey } : {})
  })
  return {
    ok: false,
    error:
      engine === "edge"
        ? "Voix indisponible pour le moment : vérifiez la connexion internet."
        : "Clé refusée, ou service injoignable. Vérifiez que la clé est copiée en entier, et la connexion internet."
  }
}

/** Les voix du compte ElevenLabs de l'utilisateur (avec la cle donnee, ou celle deja enregistree). */
async function elevenVoices(key?: string): Promise<{ ok: true; voices: { id: string; name: string }[] } | { ok: false; error: string }> {
  const apiKey = text(key) || (await currentVoiceSettings()).elevenKey
  if (!apiKey) return { ok: false, error: "Collez d'abord votre clé ElevenLabs." }
  try {
    const res = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(15_000) })
    if (res.status === 401) return { ok: false, error: "Clé ElevenLabs refusée." }
    if (!res.ok) return { ok: false, error: `ElevenLabs a répondu ${res.status}.` }
    const data = (await res.json()) as { voices?: { voice_id?: string; name?: string }[] }
    const voices = (data.voices ?? [])
      .filter((v) => typeof v.voice_id === "string" && typeof v.name === "string")
      .map((v) => ({ id: v.voice_id as string, name: (v.name as string).slice(0, 60) }))
      .slice(0, 80)
    return { ok: true, voices }
  } catch {
    return { ok: false, error: "ElevenLabs est injoignable : vérifiez la connexion internet." }
  }
}

/** Pages que la fenetre peut ouvrir dans le navigateur. */
const LINKS = new Set([
  "https://fish.audio/",
  "https://fish.audio/app/api-keys/",
  "https://elevenlabs.io/app/sign-up",
  "https://elevenlabs.io/app/settings/api-keys",
  "https://elevenlabs.io/app/voice-library"
])

let win: BrowserWindow | null = null
let wired = false

function wire() {
  if (wired) return
  wired = true
  ipcMain.handle("jarvis:voicewin:state", async () => {
    const s = await voiceState()
    return { engine: s.engine, hasFish: s.hasFish, hasEleven: s.hasEleven, preset: s.preset, presets: s.presets, fishModel: s.fishModel, fishVoices: s.fishVoices, elevenVoice: s.elevenVoice }
  })
  ipcMain.handle("jarvis:voicewin:try", (_event, voice: VoiceChoice) => tryVoice(voice))
  ipcMain.handle("jarvis:voicewin:eleven", (_event, key?: string) => elevenVoices(key))
  ipcMain.handle("jarvis:voicewin:open", async (_event, url: string) => {
    if (LINKS.has(String(url))) await shell.openExternal(String(url))
  })
}

/** Ouvre (ou ramene au premier plan) la fenetre « Ma voix ». */
export function openVoiceWindow(): void {
  wire()
  if (win && !win.isDestroyed()) {
    win.show()
    win.focus()
    return
  }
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
    height: Math.min(Math.round(780 * scale), area.height - 40),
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
  if (!app.isPackaged && process.env["ELECTRON_RENDERER_URL"]) void current.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/voice.html`)
  else void current.loadFile(join(__dirname, "../renderer/voice.html"))
}
