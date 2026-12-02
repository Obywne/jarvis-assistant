import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises"
import https from "node:https"
import { homedir } from "node:os"
import { join } from "node:path"
import { currentVoiceSettings } from "./tts"

/**
 * Voix en flux pour le telephone.
 *
 * Le moteur de voix (tts.ts, que ce fichier ne modifie pas) attend le son
 * entier avant de le rendre. Ici la meme synthese est demandee au meme
 * service, avec la meme voix de reference, mais lue au fil de l'eau : le
 * telephone commence a parler des le premier morceau.
 *
 * Mesures du 17/11/2026 (service Fish Audio, modele gratuit, PC sur une
 * liaison 4G lente) :
 * - ouvrir une liaison chiffree avec le service prend 2 a 3 s a elle seule,
 *   et le service la referme apres chaque synthese : c'etait l'essentiel de
 *   l'attente. Des liaisons sont donc ouvertes d'avance et tenues pretes
 *   (simple visite, aucune synthese, aucun cout) des qu'une demande arrive du
 *   telephone ;
 * - sur une liaison deja ouverte, le premier son arrive en 1 a 1,5 s ;
 * - le reglage « latency: balanced » du service n'apporte rien, et aucune
 *   « mise en route » de la voix n'est necessaire cote fournisseur.
 *
 * Le son est demande brut (16 bits mono) plutot qu'en MP3 : c'est la meme
 * voix avant compression, et le telephone le joue sans rien decoder. Verifie
 * en le faisant relire par Whisper.
 *
 * Si le moteur du moment n'est pas Fish Audio, ou si le flux echoue, rien ne
 * change : le telephone retombe sur le chemin habituel (/tts).
 */

// Memes valeurs que dans tts.ts, qui ne les exporte pas. Si la voix y est
// changee de service ou de modele, ces lignes sont a aligner.
const FISH_HOST = "api.fish.audio"
const FISH_PATH = "/v1/tts"
const FISH_MODEL = "s2.1-pro-free"
export const STREAM_RATE = 44100

/** Phrases courtes deja synthetisees : elles repartent du disque, sans nouvelle synthese. */
const CACHE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "tts-cache")
const KEEP_CHARS = 90

/** Meme preparation du texte que la voix du PC (sigle, guillemets, tirets). */
function spoken(text: string): string {
  return text
    .replace(/\bJ\.?\s?A\.?\s?R\.?\s?V\.?\s?I\.?\s?S\.?\b/gi, "Jarvis")
    .replace(/[«»“”"]/g, "")
    .replace(/\s*[-–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
}

export type VoiceStream = {
  chunks: Buffer[]
  bytes: number
  done: boolean
  failed: boolean
  at: number
  listeners: Set<() => void>
}

const streams = new Map<string, VoiceStream>()

// ---------------------------------------------------------------- liaisons tenues pretes

/** Liaisons avec le service de voix, gardees ouvertes entre deux usages. */
const agent = new https.Agent({ keepAlive: true, keepAliveMsecs: 10_000, maxSockets: 8, maxFreeSockets: 3 })
let warmUntil = 0
let warmTimer: ReturnType<typeof setInterval> | null = null

/** Une simple visite du service : la liaison s'ouvre (ou reste en vie) et attend la prochaine synthese. */
function visit(): void {
  const req = https.request({ host: FISH_HOST, path: "/", method: "GET", agent, timeout: 10_000 }, (res) => res.resume())
  req.on("timeout", () => req.destroy())
  req.on("error", () => undefined)
  req.end()
}

/** Deux visites en meme temps : s'il reste une liaison libre elle est entretenue, et une seconde s'ouvre a cote. */
function spare(): void {
  visit()
  visit()
}

/**
 * Tient le service de voix pret pendant trois minutes : a appeler des qu'une
 * demande arrive du telephone, pendant que le cerveau reflechit. La reponse
 * trouvera une liaison deja ouverte au lieu d'attendre 2 a 3 s.
 */
export function warmVoice(): void {
  warmUntil = Date.now() + 3 * 60_000
  spare()
  if (warmTimer) return
  warmTimer = setInterval(() => {
    if (Date.now() > warmUntil) {
      if (warmTimer) clearInterval(warmTimer)
      warmTimer = null
      return
    }
    spare()
  }, 20_000)
}

/**
 * Une longue phrase se dit en deux temps, coupee a la virgule la plus proche
 * de son milieu : le premier son arrive d'autant plus vite que le morceau est
 * court, et la suite se prepare pendant qu'il se dit.
 */
export function speechChunks(sentence: string): string[] {
  const text = sentence.trim()
  if (text.length <= 80) return text ? [text] : []
  let best = -1
  const middle = text.length / 2
  for (let i = 25; i < text.length - 25; i++) {
    if ((text[i] === "," || text[i] === ";" || text[i] === ":") && text[i + 1] === " ") {
      // « ..., monsieur, ... » : l'adresse reste avec ce qui la precede.
      if (/^ monsieur\b/i.test(text.slice(i + 1, i + 12))) continue
      if (best < 0 || Math.abs(i - middle) < Math.abs(best - middle)) best = i
    }
  }
  if (best < 0) return [text]
  return [text.slice(0, best + 1).trim(), text.slice(best + 1).trim()]
}

let trimming = false
/** Garde au plus 300 phrases sur disque (les plus anciennes partent). */
async function trim() {
  if (trimming) return
  trimming = true
  try {
    const names = (await readdir(CACHE)).filter((n) => n.endsWith(".pcm"))
    if (names.length <= 300) return
    const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(CACHE, name)).catch(() => null))?.mtimeMs ?? 0 })))
    dated.sort((a, b) => a.at - b.at)
    await Promise.all(dated.slice(0, names.length - 250).map((f) => unlink(join(CACHE, f.name)).catch(() => {})))
  } catch {
    /* dossier absent : rien a ranger */
  } finally {
    trimming = false
  }
}

/** Demande la synthese au service et pousse le son dans le flux au fur et a mesure. */
function synthesize(stream: VoiceStream, key: string, reference: string | undefined, clean: string, tell: () => void, retry: boolean): Promise<void> {
  return new Promise((resolve) => {
    const body = JSON.stringify({ text: clean, reference_id: reference || undefined, format: "pcm", sample_rate: STREAM_RATE })
    let settled = false
    const finish = (failed: boolean) => {
      if (settled) return
      settled = true
      // Liaison tenue prete mais refermee entre-temps par le service : un second essai, sur une liaison neuve.
      if (failed && !stream.bytes && retry) {
        void synthesize(stream, key, reference, clean, tell, false).then(resolve)
        return
      }
      if (failed) stream.failed = true
      resolve()
    }
    const req = https.request(
      {
        host: FISH_HOST,
        path: FISH_PATH,
        method: "POST",
        agent,
        timeout: 45_000,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "content-length": Buffer.byteLength(body), model: FISH_MODEL }
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          console.error("[jarvis] voix en flux: refus", res.statusCode)
          finish(true)
          return
        }
        res.on("data", (chunk: Buffer) => {
          stream.chunks.push(chunk)
          stream.bytes += chunk.length
          tell()
        })
        res.on("end", () => finish(false))
        res.on("error", () => finish(true))
      }
    )
    req.on("timeout", () => req.destroy(new Error("delai depasse")))
    req.on("error", (error) => {
      if (!retry || stream.bytes) console.error("[jarvis] voix en flux:", error.message)
      finish(true)
    })
    req.end(body)
    // La liaison qui vient de servir sera refermee par le service : on en rouvre aussitot pour la phrase suivante.
    spare()
  })
}

/**
 * Lance la synthese en flux d'une phrase, ou retrouve celle deja en route
 * (le PC la demarre des que la phrase est connue, le telephone s'y raccroche
 * un instant plus tard). Null si le flux n'est pas possible.
 */
export async function startStream(text: string): Promise<VoiceStream | null> {
  let settings: { enginePref?: string; fishKey?: string; fishModel?: string }
  try {
    settings = (await currentVoiceSettings()) as typeof settings
  } catch {
    return null
  }
  // Meme choix de moteur que tts.ts : Fish s'il est demande, ou s'il est disponible en mode automatique.
  const key = settings.fishKey
  const fish = Boolean(key) && settings.enginePref !== "edge" && settings.enginePref !== "eleven"
  if (!fish || !key) return null
  const clean = spoken(text)
  if (!clean) return null

  const now = Date.now()
  const hit = streams.get(clean)
  if (hit && !hit.failed && now - hit.at < 60_000) return hit

  const stream: VoiceStream = { chunks: [], bytes: 0, done: false, failed: false, at: now, listeners: new Set() }
  streams.set(clean, stream)
  for (const [k, old] of streams) if (now - old.at > 60_000) streams.delete(k)

  const tell = () => {
    for (const listener of [...stream.listeners]) {
      try {
        listener()
      } catch {
        /* un auditeur parti ne gene pas les autres */
      }
    }
  }

  // Phrase courte deja dite avec cette voix : elle repart du disque.
  const keep = clean.length <= KEEP_CHARS
  const file = join(CACHE, createHash("sha1").update(`${settings.fishModel ?? ""}|${FISH_MODEL}|${STREAM_RATE}|${clean}`).digest("hex") + ".pcm")
  if (keep) {
    const cached = await readFile(file).catch(() => null)
    if (cached?.length) {
      stream.chunks.push(cached)
      stream.bytes = cached.length
      stream.done = true
      tell()
      return stream
    }
  }

  void synthesize(stream, key, settings.fishModel, clean, tell, true).then(() => {
    stream.done = true
    tell()
    if (keep && !stream.failed && stream.bytes > 4000) {
      void mkdir(CACHE, { recursive: true })
        .then(() => writeFile(file, Buffer.concat(stream.chunks)))
        .then(() => trim())
        .catch(() => {})
    }
  })
  return stream
}

/** Attend le premier morceau de son, ou la fin (echec compris). */
export function firstSound(stream: VoiceStream): Promise<void> {
  if (stream.bytes > 0 || stream.done) return Promise.resolve()
  return new Promise((resolve) => {
    const listener = () => {
      if (stream.bytes > 0 || stream.done) {
        stream.listeners.delete(listener)
        resolve()
      }
    }
    stream.listeners.add(listener)
  })
}
