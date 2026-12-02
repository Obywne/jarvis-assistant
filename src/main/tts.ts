/**
 * Synthèse vocale JARVIS.
 *
 * Trois moteurs, du plus caractérisé au plus universel :
 *
 *  1. Fish Audio - voix de majordome choisies dans sa bibliothèque publique.
 *     Une clé gratuite suffit ; le modèle gratuit `s2.1-pro-free` est utilisé.
 *  2. ElevenLabs - voix cinématographiques, clé payante ou offre gratuite.
 *  3. Edge Neural - gratuit, sans compte, voix françaises Microsoft.
 *
 * Dans tous les cas, le renderer applique ensuite sa chaîne DSP (gravité,
 * présence, compression, saturation douce, petite réverbération).
 *
 * Clés acceptées :
 *   - FISH_API_KEY / FISH_AUDIO_API_KEY
 *   - ELEVENLABS_API_KEY / XI_API_KEY
 *   - ou le panneau « VOIX » de JARVIS (stockage local).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { VoiceEngine, VoicePatch, VoiceState } from "../shared/types"

/**
 * Voix Edge : aucune imitation d'une personne réelle, uniquement les voix
 * neurales Microsoft. Les réglages sont réglés pour un majordome calme.
 */
const EDGE_FORMAT = "audio-24khz-48kbitrate-mono-mp3"

export const VOICE_PRESETS = {
  henri: {
    label: "Henri",
    blurb: "Majordome classique, timbre clair",
    voice: "fr-FR-HenriNeural",
    rate: -5,
    pitch: -1,
    depth: 0.955
  },
  grave: {
    label: "Henri Grave",
    blurb: "Très basse, présence cinéma",
    voice: "fr-FR-HenriNeural",
    rate: -9,
    pitch: -2,
    depth: 0.94
  },
  remy: {
    label: "Rémy",
    blurb: "Plus jeune, plus fluide",
    voice: "fr-FR-RemyMultilingualNeural",
    rate: -3,
    pitch: 0,
    depth: 0.962
  },
  gerard: {
    label: "Gérard",
    blurb: "Accent belge, ton posé",
    voice: "fr-BE-GerardNeural",
    rate: -5,
    pitch: -1,
    depth: 0.955
  },
  fabrice: {
    label: "Fabrice",
    blurb: "Accent suisse, diction nette",
    voice: "fr-CH-FabriceNeural",
    rate: -5,
    pitch: -1,
    depth: 0.958
  },
  thierry: {
    label: "Thierry",
    blurb: "Accent québécois, chaleureux",
    voice: "fr-CA-ThierryNeural",
    rate: -4,
    pitch: 0,
    depth: 0.965
  }
} as const

export type VoicePreset = keyof typeof VOICE_PRESETS

const VOICE_FILE = join(
  process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
  "Jarvis",
  "voice.json"
)

const LEGACY_FILES = [
  join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "tts.json"),
  join(homedir(), ".config", "jarvis", "tts.json")
]

const ELEVEN_URL = "https://api.elevenlabs.io/v1/text-to-speech"
const ELEVEN_MODEL = "eleven_multilingual_v2"
/** George : grave, calme, très « majordome », multilingue. */
const ELEVEN_VOICE = "JBFqnCBsd6RMkjVDRZzb"

const FISH_URL = "https://api.fish.audio/v1/tts"
const FISH_MODEL = "s2.1-pro-free"
/**
 * Voix de majordome de la bibliothèque publique de Fish Audio. Celle par
 * défaut est francophone.
 */
export const FISH_VOICES = {
  fr: {
    id: "07a5d80a232f49e2a420ffb9a8d87ff1",
    label: "Jarvis FR",
    blurb: "Calme, posé, français"
  },
  frGrave: {
    id: "e9362f63a00c41209aec3851a8c30ea8",
    label: "JARVIS FR grave",
    blurb: "Très bas, robotique"
  },
  en: {
    id: "612b878b113047d9a770c069c8b4fdfe",
    label: "Jarvis EN",
    blurb: "Voix anglaise"
  }
} as const
const FISH_JARVIS = FISH_VOICES.frGrave.id

type Stored = {
  preset?: string
  rate?: number
  pitch?: number
  depth?: number
  engine?: string
  fishKey?: string
  fishModel?: string
  elevenKey?: string
  elevenVoice?: string
}

type Resolved = {
  preset: VoicePreset
  rate: number
  pitch: number
  depth: number
  enginePref: "auto" | VoiceEngine
  fishKey: string
  fishModel: string
  elevenKey: string
  elevenVoice: string
}

let stored: Stored | null = null
let cachedCtor: any = null

const isPreset = (value: unknown): value is VoicePreset =>
  typeof value === "string" && value in VOICE_PRESETS

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const finite = (value: unknown, fallback: number) => {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

async function readJson(path: string): Promise<any | null> {
  try {
    return JSON.parse(await readFile(path, "utf8"))
  } catch {
    return null
  }
}

async function loadStored(): Promise<Stored> {
  if (stored) return stored

  const primary = (await readJson(VOICE_FILE)) ?? {}
  const legacy = (await readJson(LEGACY_FILES[0])) ?? (await readJson(LEGACY_FILES[1])) ?? {}

  stored = {
    preset: primary.preset,
    rate: primary.rate,
    pitch: primary.pitch,
    depth: primary.depth,
    engine: primary.engine,
    fishKey: primary.fishKey,
    fishModel: primary.fishModel,
    elevenKey: primary.elevenKey ?? legacy.apiKey ?? legacy.elevenlabs,
    elevenVoice: primary.elevenVoice ?? legacy.voiceId
  }
  return stored
}

function resolve(raw: Stored): Resolved {
  const preset = isPreset(raw.preset) ? raw.preset : "henri"
  const base = VOICE_PRESETS[preset]
  const enginePref: "auto" | VoiceEngine =
    raw.engine === "edge" || raw.engine === "fish" || raw.engine === "eleven"
      ? raw.engine
      : "auto"

  return {
    preset,
    rate: clamp(finite(raw.rate, base.rate), -22, 6),
    pitch: clamp(finite(raw.pitch, base.pitch), -4, 2),
    depth: clamp(finite(raw.depth, base.depth), 0.9, 1.005),
    enginePref,
    fishKey: String(
      process.env.FISH_API_KEY ?? process.env.FISH_AUDIO_API_KEY ?? raw.fishKey ?? ""
    ).trim(),
    fishModel: String(raw.fishModel ?? "").trim() || FISH_JARVIS,
    elevenKey: String(
      process.env.ELEVENLABS_API_KEY ?? process.env.XI_API_KEY ?? raw.elevenKey ?? ""
    ).trim(),
    elevenVoice: String(raw.elevenVoice ?? "").trim() || ELEVEN_VOICE
  }
}

async function save(raw: Stored) {
  stored = raw
  await mkdir(join(VOICE_FILE, ".."), { recursive: true })
  await writeFile(VOICE_FILE, JSON.stringify(raw, null, 2), "utf8")
}

export async function currentVoice(): Promise<VoicePreset> {
  return resolve(await loadStored()).preset
}

export async function currentVoiceSettings(): Promise<Resolved> {
  return resolve(await loadStored())
}

export async function setVoice(next: VoicePreset): Promise<string> {
  const raw = { ...(await loadStored()), preset: next }
  delete raw.rate
  delete raw.pitch
  delete raw.depth
  await save(raw)
  return VOICE_PRESETS[next].label
}

function activeEngine(settings: Resolved): VoiceEngine {
  if (settings.enginePref === "edge") return "edge"
  if (settings.enginePref === "fish") return settings.fishKey ? "fish" : "edge"
  if (settings.enginePref === "eleven") return settings.elevenKey ? "eleven" : "edge"
  if (settings.fishKey) return "fish"
  if (settings.elevenKey) return "eleven"
  return "edge"
}

export async function voiceState(): Promise<VoiceState> {
  const settings = resolve(await loadStored())
  return {
    preset: settings.preset,
    presetLabel: VOICE_PRESETS[settings.preset].label,
    presets: (Object.keys(VOICE_PRESETS) as VoicePreset[]).map((id) => ({
      id,
      label: VOICE_PRESETS[id].label,
      blurb: VOICE_PRESETS[id].blurb,
      voice: VOICE_PRESETS[id].voice
    })),
    rate: settings.rate,
    pitch: settings.pitch,
    depth: settings.depth,
    engine: activeEngine(settings),
    enginePref: settings.enginePref,
    hasFish: Boolean(settings.fishKey),
    hasEleven: Boolean(settings.elevenKey),
    fishModel: settings.fishModel,
    fishVoices: (Object.keys(FISH_VOICES) as Array<keyof typeof FISH_VOICES>).map((id) => ({
      id: FISH_VOICES[id].id,
      label: FISH_VOICES[id].label,
      blurb: FISH_VOICES[id].blurb
    })),
    elevenVoice: settings.elevenVoice
  }
}

export async function setVoiceSettings(patch: VoicePatch): Promise<VoiceState> {
  const raw: Stored = { ...(await loadStored()) }

  if (patch.preset && isPreset(patch.preset)) {
    raw.preset = patch.preset
    // Nouveau profil : on repart de ses réglages natifs.
    delete raw.rate
    delete raw.pitch
    delete raw.depth
  }
  if (patch.rate !== undefined) raw.rate = clamp(finite(patch.rate, 0), -22, 6)
  if (patch.pitch !== undefined) raw.pitch = clamp(finite(patch.pitch, 0), -4, 2)
  if (patch.depth !== undefined) raw.depth = clamp(finite(patch.depth, 0.96), 0.9, 1.005)
  if (
    patch.engine === "auto" ||
    patch.engine === "edge" ||
    patch.engine === "fish" ||
    patch.engine === "eleven"
  ) {
    raw.engine = patch.engine
  }
  if (patch.fishKey !== undefined) {
    const key = String(patch.fishKey).trim()
    if (key) raw.fishKey = key
    else delete raw.fishKey
  }
  if (patch.fishModel !== undefined) {
    const model = String(patch.fishModel).trim()
    if (model) raw.fishModel = model
    else delete raw.fishModel
  }
  if (patch.elevenKey !== undefined) {
    const key = String(patch.elevenKey).trim()
    if (key) raw.elevenKey = key
    else delete raw.elevenKey
  }
  if (patch.elevenVoice !== undefined) {
    const voice = String(patch.elevenVoice).trim()
    if (voice) raw.elevenVoice = voice
    else delete raw.elevenVoice
  }

  await save(raw)
  return voiceState()
}

/** Prépare le texte pour la voix : sigles épelés, ponctuation parasite. */
function spoken(text: string): string {
  return text
    .replace(/\bJ\.?\s?A\.?\s?R\.?\s?V\.?\s?I\.?\s?S\.?\b/gi, "Jarvis")
    .replace(/[«»“”"]/g, "")
    .replace(/\s*[-–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
}

async function synthesizeFish(clean: string, settings: Resolved): Promise<string | null> {
  if (!settings.fishKey) return null

  try {
    const res = await fetch(FISH_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.fishKey}`,
        "content-type": "application/json",
        model: FISH_MODEL
      },
      body: JSON.stringify({
        text: clean,
        reference_id: settings.fishModel || undefined,
        format: "mp3",
        mp3_bitrate: 128
      }),
      signal: AbortSignal.timeout(45_000)
    })

    if (!res.ok) {
      const detail = await res.text().catch(() => "")
      console.error("[jarvis] fish audio:", res.status, detail.slice(0, 240))
      return null
    }

    const audio = Buffer.from(await res.arrayBuffer())
    if (!audio.length) return null
    console.log("[jarvis] tts (fish):", clean.length, "car. ->", audio.length, "octets")
    return audio.toString("base64")
  } catch (error) {
    console.error("[jarvis] fish audio:", error)
    return null
  }
}

async function synthesizeEleven(clean: string, settings: Resolved): Promise<string | null> {
  if (!settings.elevenKey) return null

  try {
    const res = await fetch(
      `${ELEVEN_URL}/${settings.elevenVoice}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": settings.elevenKey,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          text: clean,
          model_id: ELEVEN_MODEL,
          voice_settings: {
            stability: 0.58,
            similarity_boost: 0.8,
            style: 0.12,
            use_speaker_boost: true
          }
        }),
        signal: AbortSignal.timeout(45_000)
      }
    )

    if (!res.ok) {
      const detail = await res.text().catch(() => "")
      console.error("[jarvis] elevenlabs:", res.status, detail.slice(0, 240))
      return null
    }

    const audio = Buffer.from(await res.arrayBuffer())
    if (!audio.length) return null
    console.log("[jarvis] tts (elevenlabs):", clean.length, "car. ->", audio.length, "octets")
    return audio.toString("base64")
  } catch (error) {
    console.error("[jarvis] elevenlabs:", error)
    return null
  }
}

const signed = (value: number, unit: string) =>
  `${value >= 0 ? "+" : ""}${Math.round(value)}${unit}`

async function synthesizeEdge(clean: string, settings: Resolved): Promise<string | null> {
  try {
    if (!cachedCtor) {
      const mod: any = await import("msedge-tts")
      cachedCtor = mod.MsEdgeTTS ?? mod.default?.MsEdgeTTS ?? mod.default
    }
    if (!cachedCtor) return null

    const chosen = VOICE_PRESETS[settings.preset]
    const tts = new cachedCtor()
    await tts.setMetadata(chosen.voice, EDGE_FORMAT)

    const result: any = tts.toStream(clean, {
      rate: signed(settings.rate, "%"),
      pitch: signed(settings.pitch, "st"),
      volume: "+0%"
    })
    const stream = result?.audioStream ?? result
    if (!stream?.on) return null

    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      stream.on("end", () => resolve())
      stream.on("error", reject)
    })

    try {
      tts.close()
    } catch {
      /* ignore */
    }

    if (!chunks.length) return null
    const audio = Buffer.concat(chunks)
    console.log("[jarvis] tts (edge):", clean.length, "car. ->", audio.length, "octets")
    return audio.toString("base64")
  } catch (error) {
    console.error("[jarvis] tts:", error)
    return null
  }
}

export async function synthesize(text: string): Promise<string | null> {
  const clean = spoken(text)
  if (!clean) return null

  const settings = await currentVoiceSettings()
  const engine = activeEngine(settings)

  if (engine === "fish") {
    const fish = await synthesizeFish(clean, settings)
    if (fish) return fish
    const eleven = await synthesizeEleven(clean, settings)
    if (eleven) return eleven
    return synthesizeEdge(clean, settings)
  }

  if (engine === "eleven") {
    const eleven = await synthesizeEleven(clean, settings)
    if (eleven) return eleven
    return synthesizeEdge(clean, settings)
  }

  return synthesizeEdge(clean, settings)
}

/**
 * Essai d'un moteur précis avec les réglages enregistrés, SANS repli sur un
 * autre moteur : sert à l'assistant de premier démarrage pour dire franchement
 * si une clé fonctionne. Renvoie l'audio en base64, ou null si le moteur refuse.
 */
export async function testVoice(engine: VoiceEngine, text: string): Promise<string | null> {
  const clean = spoken(text)
  if (!clean) return null
  const settings = await currentVoiceSettings()
  if (engine === "fish") return synthesizeFish(clean, settings)
  if (engine === "eleven") return synthesizeEleven(clean, settings)
  return synthesizeEdge(clean, settings)
}

/** Voix étrangères du mode interprète. */
const FOREIGN: Record<string, string> = {
  en: "en-GB-RyanNeural",
  es: "es-ES-AlvaroNeural",
  it: "it-IT-DiegoNeural",
  de: "de-DE-ConradNeural",
  pt: "pt-PT-DuarteNeural",
  nl: "nl-NL-MaartenNeural",
  ar: "ar-SA-HamedNeural",
  ja: "ja-JP-KeitaNeural",
  zh: "zh-CN-YunxiNeural"
}

/** Synthèse dans une langue étrangère (mode interprète), voix native. */
export async function synthesizeIn(text: string, lang: string): Promise<string | null> {
  const clean = text.replace(/\s+/g, " ").trim()
  if (!clean) return null
  const voice = FOREIGN[lang]
  if (!voice) return lang === "fr" ? synthesize(clean) : null

  try {
    if (!cachedCtor) {
      const mod: any = await import("msedge-tts")
      cachedCtor = mod.MsEdgeTTS ?? mod.default?.MsEdgeTTS ?? mod.default
    }
    if (!cachedCtor) return null

    const tts = new cachedCtor()
    await tts.setMetadata(voice, EDGE_FORMAT)
    const result: any = tts.toStream(clean, { rate: "-4%", pitch: "+0st", volume: "+0%" })
    const stream = result?.audioStream ?? result
    if (!stream?.on) return null

    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (chunk: Buffer) => chunks.push(chunk))
      stream.on("end", () => resolve())
      stream.on("error", reject)
    })
    try {
      tts.close()
    } catch {
      /* ignore */
    }
    if (!chunks.length) return null
    return Buffer.concat(chunks).toString("base64")
  } catch (error) {
    console.error("[jarvis] tts:", error)
    return null
  }
}
