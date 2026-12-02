import { randomBytes } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Notifications de JARVIS sur le telephone de monsieur.
 *
 * L'appli JARVIS du telephone (Android) les affiche elle-meme : elle garde une
 * liaison de veille avec ce PC (GET /push du serveur mobile) et confirme
 * chaque notification recue. Elles n'ont pas de voix : JARVIS ne parle sur le
 * telephone que lorsqu'on lui demande quelque chose.
 *
 * ntfy (l'appli « ntfy », utilisee du temps de l'iPhone) n'est plus qu'un
 * secours : seule une alerte urgente que l'appli n'a pas confirmee part aussi
 * par la. Tant qu'aucune appli JARVIS ne s'est reliee, tout passe par ntfy
 * comme avant.
 *
 * Reglage facultatif dans %LOCALAPPDATA%\Jarvis\notify.json, champ "ntfy" :
 * "secours" (defaut), "toujours" (tout part aussi par ntfy) ou "jamais".
 * Le sujet ntfy est un identifiant aleatoire long, garde hors du depot.
 */
const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const CONFIG = join(DIR, "notify.json")
const SERVER = "https://ntfy.sh"

/** L'appli reste la destination tant qu'elle s'est reliee dans les deux dernieres semaines. */
const APP_KEPT_MS = 14 * 24 * 3600_000

type NtfyMode = "secours" | "toujours" | "jamais"
type Config = { topic: string; ntfy: NtfyMode; app: number }

let cache: Config | null = null

async function save(config: Config) {
  await mkdir(DIR, { recursive: true })
  await writeFile(CONFIG, JSON.stringify({ server: SERVER, topic: config.topic, ntfy: config.ntfy, app: config.app }, null, 2), "utf8")
}

async function load(): Promise<Config> {
  if (cache) return cache
  let parsed: Record<string, unknown> = {}
  try {
    const raw = await readFile(CONFIG, "utf8")
    parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
  } catch {
    /* premier lancement */
  }
  const known = typeof parsed.topic === "string" && parsed.topic.length >= 20
  const config: Config = {
    topic: known ? (parsed.topic as string) : `jarvis-${randomBytes(12).toString("hex")}`,
    ntfy: parsed.ntfy === "toujours" || parsed.ntfy === "jamais" ? parsed.ntfy : "secours",
    app: typeof parsed.app === "number" ? parsed.app : 0
  }
  if (!known) await save(config)
  return (cache = config)
}

export async function notifyTopic(): Promise<string> {
  return (await load()).topic
}

export async function notifyUrl(): Promise<string> {
  return `${SERVER}/${await notifyTopic()}`
}

/** Bouton sous la notification : ouvrir un lien, ou appeler JARVIS en arriere-plan. */
export type NotifyAction = { label: string; url: string; kind?: "view" | "http" }

export type NotifyOptions = {
  title?: string
  priority?: 1 | 2 | 3 | 4 | 5
  tags?: string[]
  /** Image jointe (JPEG). */
  image?: Buffer
  /** Nom et type du fichier joint, si ce n'est pas un JPEG. */
  filename?: string
  mime?: string
  actions?: NotifyAction[]
}

/** Ce que l'appli du telephone recoit. */
export type PhoneNote = NotifyOptions & { message: string }

/** Le serveur mobile, vu d'ici : il remet les notifications aux applis reliees. */
type PhoneLink = {
  /** Remet la notification (elle attend l'appli si besoin) ; vrai si une appli confirme l'avoir affichee dans le delai. */
  deliver(note: PhoneNote, waitMs: number): Promise<boolean>
  /** Une appli est reliee en ce moment. */
  connected(): boolean
}

let phone: PhoneLink | null = null

export function setPhoneLink(link: PhoneLink | null) {
  phone = link
}

/** Une appli JARVIS vient de se relier : elle devient la destination des notifications. */
export async function phoneAppSeen() {
  const config = await load()
  const now = Date.now()
  // Une ecriture par demi-journee suffit.
  if (now - config.app < 12 * 3600_000) return
  config.app = now
  await save(config).catch(() => {})
}

/**
 * Comment une notification est partie : affichee par l'appli, en attente du
 * telephone (elle s'affichera quand il se reliera), partie par ntfy, ou perdue.
 */
export type NotifyResult = "affichee" | "attente" | "ntfy" | "echec"

/** Les en-tetes HTTP n'acceptent que l'ASCII : ntfy decode ce format RFC 2047. */
const header = (value: string) => `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`
const ascii = (value: string) => value.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/[,;]/g, " ")

async function ntfy(message: string, options: NotifyOptions): Promise<boolean> {
  try {
    const topic = await notifyTopic()
    const actions = (options.actions ?? []).slice(0, 3)

    // Avec une image : envoi brut du fichier, le reste passe en en-tetes.
    if (options.image) {
      const headers: Record<string, string> = { Filename: options.filename ?? "jarvis.jpg", Message: header(message) }
      if (options.title) headers.Title = header(options.title)
      if (options.priority) headers.Priority = String(options.priority)
      if (options.tags?.length) headers.Tags = options.tags.join(",")
      if (actions.length) {
        headers.Actions = actions
          .map((a) => `${a.kind ?? "view"}, ${ascii(a.label)}, ${a.url}${a.kind === "http" ? ", method=POST" : ""}, clear=true`)
          .join("; ")
      }
      const res = await fetch(`${SERVER}/${topic}`, {
        method: "PUT",
        headers,
        body: new Blob([Uint8Array.from(options.image)], { type: options.mime ?? "image/jpeg" }),
        signal: AbortSignal.timeout(60_000)
      })
      return res.ok
    }

    // Sans image : publication JSON, accents et boutons sans contrainte.
    const res = await fetch(SERVER, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        topic,
        message,
        title: options.title,
        priority: options.priority,
        tags: options.tags,
        actions: actions.map((a) =>
          a.kind === "http"
            ? { action: "http", label: a.label, url: a.url, method: "POST", clear: true }
            : { action: "view", label: a.label, url: a.url, clear: true }
        )
      }),
      signal: AbortSignal.timeout(15_000)
    })
    return res.ok
  } catch {
    return false
  }
}

/**
 * PC relie au serveur en client : le telephone n'est plus relie a ce PC mais au
 * serveur. Les notifications de ce PC (sentinelle, surchauffe, PC fixe) lui
 * sont donc confiees ; il les remet au telephone comme les siennes.
 */
let forward: ((message: string, options: NotifyOptions) => Promise<boolean>) | null = null
export function setNotifyForward(fn: typeof forward) {
  forward = fn
}

/** Envoie une notification et dit comment elle est partie. */
export async function send(message: string, options: NotifyOptions = {}): Promise<NotifyResult> {
  if (forward) {
    if (await forward(message, options).catch(() => false)) return "affichee"
    // Serveur injoignable : une alerte urgente tente encore le secours.
    return (options.priority ?? 3) >= 4 && (await ntfy(message, options)) ? "ntfy" : "echec"
  }
  const config = await load()
  const link = phone
  const appKnown = link !== null && (link.connected() || Date.now() - config.app < APP_KEPT_MS)

  // Aucune appli JARVIS connue (iPhone seul, ou appli pas encore mise a jour) : ntfy, comme avant.
  if (!link || !appKnown) return (await ntfy(message, options)) ? "ntfy" : "echec"

  const note: PhoneNote = { message, ...options }
  if (config.ntfy === "toujours") {
    void link.deliver(note, 0).catch(() => false)
    return (await ntfy(message, options)) ? "ntfy" : "attente"
  }

  // L'appli d'abord. Si elle n'est pas reliee, inutile d'attendre sa confirmation.
  const urgent = (options.priority ?? 3) >= 4
  const shown = await link.deliver(note, link.connected() ? (urgent ? 12_000 : 6_000) : 0).catch(() => false)
  if (shown) return "affichee"
  // Pas de confirmation : la notification attend le telephone. Une alerte urgente part aussi par le secours.
  if (urgent && config.ntfy !== "jamais" && (await ntfy(message, options))) return "ntfy"
  return "attente"
}

export async function notify(message: string, options: NotifyOptions = {}): Promise<boolean> {
  return (await send(message, options)) !== "echec"
}

/** Lien Plans (Apple) vers une adresse, en voiture. L'appli Android le rend a Waze ou a Maps. */
export const mapsLink = (address: string) => `https://maps.apple.com/?daddr=${encodeURIComponent(address)}&dirflg=d`
