import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { appendFile, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { homedir, hostname, networkInterfaces, tmpdir } from "node:os"
import { cfg, patchConfig } from "../core/config"
import { createServer as createSecureServer, type Server as SecureServer } from "node:https"
import { redeemCode, SECURE_PORT } from "./pairing"
import { identity } from "./tls"
import { transcribe } from "./whisper"
import { join } from "node:path"
import type { JarvisEvent } from "../shared/types"
import { MOBILE_PAGE } from "./mobile-page"
import { ANDROID_PAGE } from "./android-page"
import { LANGUAGES, translate } from "./translate"
import { currentVoiceSettings, synthesizeIn } from "./tts"
import { firstSound, speechChunks, startStream, STREAM_RATE, warmVoice } from "./phone-voice"
import { notify, phoneAppSeen, setPhoneLink, type PhoneNote } from "./notify"
import { notePhoneAddress, setShellPhone, shellWake } from "./phone-shell"

const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const CONFIG = join(DIR, "mobile.json")
const PORT = Number(process.env.JARVIS_PORT) || 8777

const FORWARD = new Set<JarvisEvent["type"]>([
  "state",
  "model",
  "user",
  "assistant_start",
  "assistant_delta",
  "assistant_end",
  "notice",
  "panel_show",
  "ack",
  "alarm_alert",
  "globe_focus",
  "forge",
  "holo"
])

const KEEP = new Set<JarvisEvent["type"]>(["user", "assistant_end", "notice", "panel_show", "globe_focus", "forge"])

/** APK de l'appli Android, depose par android/build.ps1. */
const ANDROID_DIR = join(DIR, "android")

async function androidVersion(): Promise<{ code: number; name: string } | null> {
  try {
    const parsed = JSON.parse((await readFile(join(ANDROID_DIR, "version.json"), "utf8")).replace(/^﻿/, ""))
    return typeof parsed.code === "number" ? { code: parsed.code, name: String(parsed.name ?? "") } : null
  } catch {
    return null
  }
}

/** Page d'installation, ouverte une fois dans Chrome sur le telephone. */
function androidInstallPage(apk: string, setup: string, version: string | null): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>JARVIS pour Android</title><style>
body{margin:0;padding:28px 22px;background:#03070c;color:#d8f4ff;font-family:system-ui,sans-serif;line-height:1.5}
h1{color:#35e8ff;letter-spacing:.3em;font-size:20px;margin:0 0 6px}small{color:rgba(216,244,255,.55)}
ol{padding-left:20px}li{margin:14px 0}
a.b{display:block;text-align:center;margin:10px 0;padding:14px;border-radius:24px;border:1px solid #35e8ff;background:rgba(53,232,255,.12);color:#35e8ff;text-decoration:none;letter-spacing:.08em}
a.g{border-color:#ffc75a;color:#ffc75a;background:rgba(255,199,90,.08)}</style></head><body>
<h1>J.A.R.V.I.S.</h1><small>Appli Android ${version ? `version ${esc(version)}` : "indisponible pour le moment"}</small>
<ol>
<li>Telechargez l'appli puis ouvrez le fichier. Android demande d'autoriser Chrome a installer des applis : acceptez, puis installez.<a class="b" href="${esc(apk)}">TELECHARGER JARVIS</a></li>
<li>Une fois installee, revenez ici et reliez-la au PC :<a class="b g" href="${esc(setup)}">CONFIGURER L'APPLI</a></li>
<li>Dans l'appli, autorisez le micro et les notifications. Dites ensuite « Jarvis ».</li>
</ol></body></html>`
}

/**
 * Reglages fins de l'ecoute du telephone (seuils du mot « Jarvis », du verrou
 * vocal, de la fin de phrase) : fichier facultatif tuning.json, pour ajuster
 * sans reinstaller l'appli. Absent ou illisible : l'appli garde ses valeurs.
 */
async function androidTuning(): Promise<Record<string, number>> {
  try {
    const parsed = JSON.parse((await readFile(join(ANDROID_DIR, "tuning.json"), "utf8")).replace(/^﻿/, ""))
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Oreille embarquee du telephone : le modele de transcription qu'il doit
 * telecharger et utiliser (fichier facultatif ear.json : nom, famille,
 * fichiers avec taille, empreinte et adresse). Le changer ici change de modele
 * sans reinstaller l'appli. Absent ou illisible : l'appli garde le sien.
 */
async function androidEar(): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse((await readFile(join(ANDROID_DIR, "ear.json"), "utf8")).replace(/^\uFEFF/, ""))
    return parsed && typeof parsed === "object" && Array.isArray(parsed.files) ? parsed : null
  } catch {
    return null
  }
}

/** Sons d'essai de l'oreille embarquee (vraies phrases de monsieur, ordres de synthese) : le telephone vient les chercher pour se mesurer. */
const EAR_TEST_DIR = join(ANDROID_DIR, "ear-test")

/** Scenarios que le telephone joue seul, sans le PC ni l'IA. */
async function phoneScenarioList(): Promise<{ name: string; triggers: string[]; steps: string[] }[]> {
  const { phoneScenarios, triggerPhrases } = await import("./routines")
  return phoneScenarios().map((r) => ({ name: r.name, triggers: triggerPhrases(r), steps: r.steps }))
}

/** Phrases courtes deja synthetisees pour le telephone (meme voix, meme texte) : elles repartent sans nouvelle synthese. */
const VOICE_CACHE = join(DIR, "tts-cache")
const VOICE_KEEP_CHARS = 90

/** Fin de phrase dans un texte qui arrive au fil de l'eau (meme regle que la voix du PC), ou -1. */
function sentenceEnd(buffer: string): number {
  for (let i = 0; i < buffer.length; i++) {
    const ch = buffer[i]
    if (ch === "\n") return i + 1
    if (".!?…".includes(ch) && i + 1 < buffer.length && /\s/.test(buffer[i + 1])) return i + 1
  }
  return -1
}

let currentUrl: string | null = null
let activeServer: MobileServer | null = null
/** Le serveur de ce poste, meme s'il n'ecoute pas encore (ni Tailscale, ni reseau local ouvert). */
let knownServer: MobileServer | null = null

/**
 * Ouvre l'ecoute sur le reseau local (premier appairage d'un autre poste). Le
 * choix est retenu dans la configuration. Faux si le serveur n'a pas pu ecouter.
 */
export async function openLanAccess(): Promise<boolean> {
  return knownServer ? knownServer.openLan() : false
}

/**
 * Renouvelle la cle d'acces : tous les postes clients et tous les liens de
 * navigateur deja distribues cessent de marcher sur-le-champ. Les connecteurs
 * (qui ont leur propre cle) ne sont pas concernes. Faux si le serveur est arrete.
 */
export async function renewAccessKey(): Promise<boolean> {
  if (!knownServer) return false
  await knownServer.renewKey()
  return true
}

/**
 * Tailscale vient d'apparaitre sur ce PC (installe ou connecte apres le
 * demarrage de JARVIS) : on se met a l'ecouter, sans redemarrer.
 */
export async function refreshTailscaleAccess(): Promise<void> {
  await knownServer?.listenTailscale()
}

/**
 * Liens de la page de controle de JARVIS, pour un navigateur : sur le reseau
 * local (liaison chiffree, si elle est ouverte) et par Tailscale (s'il est la).
 */
export function accessLinks(): { lan: string | null; tailscale: string | null } {
  const server = knownServer
  if (!server) return { lan: null, tailscale: null }
  return server.links()
}

/** Adresse de ce poste sur le reseau local (la premiere, hors Tailscale), ou null. */
export function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue
      const [a, b] = addr.address.split(".").map(Number)
      if (a === 100 && b >= 64 && b <= 127) continue
      if (a === 169 && b === 254) continue
      return addr.address
    }
  }
  return null
}

/**
 * Pilotage du telephone : envoie une action a l'appli Android (liaison en
 * direct) et attend son resultat. Utilise par `jarvis-ui telephone ...`.
 */
/**
 * Commande executee par un PC relie au coeur en client (son ecran, ses applis Windows, ses fichiers) :
 * la meme passerelle que sur le PC lui-meme, appelee a distance. Le PC repond par /phone/result.
 */
export function pcCommand(command: string, args: string[], timeoutMs = 30_000): Promise<{ ok: boolean; text: string }> {
  if (!activeServer) return Promise.resolve({ ok: false, text: "serveur des appareils inactif" })
  return activeServer.pc(command, args, timeoutMs)
}

export function phoneCommand(action: string, args: string[], timeoutMs = 25_000): Promise<{ ok: boolean; text: string }> {
  if (!activeServer) return Promise.resolve({ ok: false, text: "acces mobile inactif sur le PC" })
  return activeServer.phone(action, args, timeoutMs)
}

export function mobileUrl(): string | null {
  return currentUrl
}

/** Adresse Tailscale (plage CGNAT 100.64.0.0/10) : seul point d'ecoute autorise. */
function tailscaleIP(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue
      const [a, b] = addr.address.split(".").map(Number)
      if (a === 100 && b >= 64 && b <= 127) return addr.address
    }
  }
  return null
}

/**
 * Deux cles : `token` donne le controle complet (page iPhone), `actionToken`
 * ne permet que les actions des boutons de notification. Seule la seconde
 * transite par le service de notifications.
 */
async function loadTokens(): Promise<{ token: string; actionToken: string }> {
  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse((await readFile(CONFIG, "utf8")).replace(/^﻿/, ""))
  } catch {
    /* premier lancement */
  }
  const valid = (value: unknown) => typeof value === "string" && value.length >= 16
  const token = valid(parsed.token) ? (parsed.token as string) : randomBytes(16).toString("hex")
  const actionToken = valid(parsed.actionToken) ? (parsed.actionToken as string) : randomBytes(16).toString("hex")
  if (parsed.token !== token || parsed.actionToken !== actionToken) {
    await mkdir(DIR, { recursive: true })
    await writeFile(CONFIG, JSON.stringify({ token, actionToken }, null, 2), "utf8")
  }
  return { token, actionToken }
}

let actionBase: string | null = null

/** Actions autorisees depuis un bouton de notification. */
export type MobileAction = "sentinel-off" | "deter" | "snooze"

/** Notification destinee a l'appli du telephone, gardee jusqu'a ce qu'elle confirme l'avoir affichee. */
type QueuedNote = {
  id: string
  at: number
  title: string
  message: string
  priority: number
  tags: string[]
  image?: Buffer
  mime?: string
  actions: { label: string; url: string; kind: "view" | "http" }[]
  /** Instant de la confirmation par l'appli (0 : pas encore affichee). */
  shownAt: number
}

/** URL qu'un bouton de notification appelle (null si l'acces mobile est inactif). */
export function actionUrl(action: MobileAction): string | null {
  return actionBase ? `${actionBase}&a=${action}` : null
}

/** Adresse d'une page de JARVIS, cle comprise (« /portail » : le direct de la camera du portail). */
export function deviceUrl(path: string): string | null {
  return currentUrl ? currentUrl.replace("/?k=", `${path}?k=`) : null
}

/** URL ou l'agent d'un autre PC depose ses alertes, pour qu'elles s'affichent dans l'appli comme les notres. */
export function notifyRelayUrl(): string | null {
  return actionBase ? `${actionBase}&a=notify` : null
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error("trop volumineux"))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

const BASE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff"
}

/**
 * JARVIS dans la poche : une page web servie uniquement sur le reseau Tailscale,
 * protegee par une cle. L'iPhone envoie des ordres et recoit le flux en direct.
 */
export class MobileServer {
  private server: Server | null = null
  /** Liaison chiffree du reseau local (ouverte au premier appairage). */
  private secure: SecureServer | null = null
  /** Les taches de fond du serveur sont-elles lancees ? */
  private started = false
  private token = ""
  private actionToken = ""
  private onAction: ((action: MobileAction) => Promise<string>) | null = null
  private onLetter: ((jpeg: Buffer, fromPhone?: boolean) => Promise<void>) | null = null

  /**
   * Photo jointe dans l'appli, en attente de sa consigne. Elle part avec la
   * prochaine demande du telephone, dite (« Jarvis, ... ») ou ecrite, dans les
   * dix minutes ; la croix de l'appli la retire.
   */
  private pendingPhoto: { image: Buffer; at: number } | null = null

  private photoWaiting(): boolean {
    if (this.pendingPhoto && Date.now() - this.pendingPhoto.at > 10 * 60_000) this.pendingPhoto = null
    return this.pendingPhoto !== null
  }

  /** La demande du telephone emporte la photo en attente, s'il y en a une : elle va a l'atelier. */
  private withPhoto(text: string): boolean {
    if (!this.photoWaiting() || !this.onForge) return false
    const image = this.pendingPhoto!.image
    this.pendingPhoto = null
    void this.onForge(image, text, true)
    return true
  }

  setLetterHandler(handler: (jpeg: Buffer, fromPhone?: boolean) => Promise<void>) {
    this.onLetter = handler
  }

  private onForge: ((image: Buffer | null, text: string, fromPhone?: boolean) => Promise<string>) | null = null
  setForgeHandler(handler: (image: Buffer | null, text: string, fromPhone?: boolean) => Promise<string>) {
    this.onForge = handler
  }

  private onScenario: ((name: string, said: string) => void) | null = null
  setScenarioHandler(handler: (name: string, said: string) => void) {
    this.onScenario = handler
  }

  private onContext: ((event: string, detail: string) => Promise<void>) | null = null
  setContextHandler(handler: (event: string, detail: string) => Promise<void>) {
    this.onContext = handler
  }

  setActionHandler(handler: (action: MobileAction) => Promise<string>) {
    this.onAction = handler
  }
  private readonly clients = new Set<ServerResponse>()
  /** Liaisons ouvertes par l'appli Android elle-meme (et non par une page). */
  private readonly natives = new Set<ServerResponse>()
  /** PC relies en client : ils recoivent tous les evenements (leur ecran les affiche) et les commandes « pc ». */
  private readonly pcs = new Set<ServerResponse>()
  private readonly pending = new Map<string, (result: { ok: boolean; text: string }) => void>()

  async phone(action: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; text: string }> {
    // Le telephone vient de parler mais sa liaison en direct n'est pas encore montee : on l'attend trois
    // secondes au plus. Echouer tout de suite coutait au cerveau une etape entiere (huit secondes) pour reessayer.
    if (!this.natives.size && Date.now() - this.lastPhoneAt < 3 * 60_000) {
      for (let i = 0; i < 30 && !this.natives.size; i++) await new Promise((r) => setTimeout(r, 100))
    }
    if (!this.natives.size) {
      return {
        ok: false,
        text: "telephone injoignable : l'appli JARVIS du Fold n'est pas reliee en ce moment (ecran eteint depuis longtemps, ou appli fermee)"
      }
    }
    const id = randomBytes(6).toString("hex")
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, text: "pas de reponse du telephone (delai depasse)" })
      }, timeoutMs)
      this.pending.set(id, (result) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(result)
      })
      const data = `data: ${JSON.stringify({ type: "phone_cmd", id, action, args })}\n\n`
      for (const client of this.natives) client.write(data)
    })
  }
  /** Commande « pc » : envoyee au PC client, qui l'execute sur sa propre passerelle et repond par /phone/result. */
  async pc(command: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; text: string }> {
    if (!this.pcs.size) return { ok: false, text: "le PC JARVIS n'est pas relie au coeur en ce moment (eteint, ou application fermee)" }
    const id = randomBytes(6).toString("hex")
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, text: "pas de reponse du PC (delai depasse)" })
      }, timeoutMs)
      this.pending.set(id, (result) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(result)
      })
      const data = `data: ${JSON.stringify({ type: "pc_cmd", id, command, args })}\n\n`
      for (const pc of this.pcs) pc.write(data)
    })
  }

  // ---------------------------------------------------------------- ordres executes par le telephone seul

  /**
   * Phrases qui ont l'air d'un ordre que le telephone sait executer seul
   * (alarme, minuteur, lampe, volume, lecture, itineraire...). Le tri exact
   * se fait sur le telephone (Orders.kt) : ici, on evite seulement un
   * aller-retour inutile pour tout le reste.
   */
  private static readonly LOCAL_HINT =
    /\b(alarmes?|r[ée]veils?|r[ée]veille|minuteur|minuterie|chrono|lampe|torche|flash|volume|pause|suivante?|pr[ée]c[ée]dente?|ne pas d[ée]ranger|verrouille|emm[èe]ne|itin[ée]raire|gps|waze|navigation|direction|plus fort|moins fort|on rentre|je rentre|rentrer|retour (?:[àa] la )?maison|(?:aller|on va|je vais|on part|je pars) (?:chez|au|aux|[àa] la|[àa] l['’]|[àa]) \S+)\b/i
  private static readonly OPEN_HINT = /^\W*(ouvre|lance|d[ée]marre)\b/i

  private onWarm: (() => void) | null = null
  /** Prevenu des que le telephone entend « Jarvis » (avant meme la fin de la phrase). */
  setWarmHandler(handler: () => void) {
    this.onWarm = handler
  }

  private onLocal: ((said: string) => void) | null = null
  /** Prevenu quand le telephone a execute lui-meme un ordre que le PC lui a rendu. */
  setLocalHandler(handler: (said: string) => void) {
    this.onLocal = handler
  }

  /**
   * Le PC a mieux entendu la phrase que le telephone : si c'est un ordre simple,
   * le telephone l'execute tout de suite (action « local ») et le cerveau n'est
   * pas sollicite. Vrai si l'ordre a ete execute.
   */
  private async tryLocal(text: string): Promise<boolean> {
    const words = text.trim().split(/\s+/).length
    if (words > 16 || !(MobileServer.LOCAL_HINT.test(text) || (words <= 4 && MobileServer.OPEN_HINT.test(text)))) return false
    if (!this.natives.size) return false
    const started = Date.now()
    const done = await this.phone("local", [text], 6_000).catch(() => ({ ok: false, text: "" }))
    await appendFile(
      join(ANDROID_DIR, "app.log"),
      `${new Date().toLocaleTimeString("fr-FR")} [ordre rendu au telephone en ${Date.now() - started} ms] « ${text} » -> ${done.ok ? "execute sur place" : "pas un ordre simple, le cerveau s'en charge"}\n`
    ).catch(() => {})
    if (done.ok) this.onLocal?.(text)
    return done.ok
  }

  /** Sons pris pour « Jarvis » par le telephone, gardes pour regler l'ecoute sur de vrais exemples (les soixante derniers). */
  private async keepWakeSample(pcm: Buffer, accepted: boolean, conf: string, hiss: string) {
    const dir = join(ANDROID_DIR, "wake")
    await mkdir(dir, { recursive: true })
    const header = Buffer.alloc(44)
    header.write("RIFF", 0)
    header.writeUInt32LE(36 + pcm.length, 4)
    header.write("WAVEfmt ", 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(1, 22)
    header.writeUInt32LE(16000, 24)
    header.writeUInt32LE(32000, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write("data", 36)
    header.writeUInt32LE(pcm.length, 40)
    const now = new Date()
    const two = (n: number) => String(n).padStart(2, "0")
    const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
    const safe = (v: string) => v.replace(/[^0-9.-]/g, "").slice(0, 6) || "0"
    await writeFile(join(dir, `${stamp}-${accepted ? "retenu" : "ecarte"}-conf${safe(conf)}-siff${safe(hiss)}.wav`), Buffer.concat([header, pcm]))
    const names = (await readdir(dir)).filter((n) => n.endsWith(".wav")).sort()
    await Promise.all(names.slice(0, Math.max(0, names.length - 60)).map((n) => unlink(join(dir, n)).catch(() => {})))
  }

  // ---------------------------------------------------------------- notifications de l'appli

  /**
   * Liaisons de veille des applis (GET /push) : ouvertes en permanence mais
   * muettes. Rien n'y passe tant qu'il n'y a pas de notification, sauf un signe
   * de vie tous les quarts d'heure : la radio du telephone dort.
   */
  private readonly pushers = new Set<ServerResponse>()
  /** Liaisons en direct des applis qui savent afficher une notification (ecran allume). */
  private readonly notifiers = new Set<ServerResponse>()
  private notes: QueuedNote[] = []
  private readonly noteWaiters = new Map<string, (shown: boolean) => void>()
  private watch: ReturnType<typeof setInterval> | null = null

  private noteEvent(n: QueuedNote): string {
    const event = {
      type: "push",
      id: n.id,
      at: n.at,
      title: n.title,
      message: n.message,
      priority: n.priority,
      tags: n.tags,
      image: n.image ? { bytes: n.image.length, mime: n.mime ?? "image/jpeg" } : null,
      actions: n.actions
    }
    return `data: ${JSON.stringify(event)}\n\n`
  }

  /** Une notification confirmee reste dix minutes (le temps de servir son image) ; les autres attendent le telephone un jour. */
  private pruneNotes() {
    const now = Date.now()
    this.notes = this.notes.filter((n) => (n.shownAt ? now - n.shownAt < 10 * 60_000 : now - n.at < 24 * 3600_000))
    while (this.notes.length > 40) this.notes.shift()
    // Les images les plus anciennes partent d'abord : 40 Mo gardes au plus.
    let bytes = 0
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const image = this.notes[i].image
      if (!image) continue
      bytes += image.length
      if (bytes > 40 * 1024 * 1024) this.notes[i].image = undefined
    }
  }

  /** Une appli vient de se relier : elle recoit ce qui l'attendait. */
  private flushNotes(link: ServerResponse) {
    this.pruneNotes()
    for (const n of this.notes) if (!n.shownAt) link.write(this.noteEvent(n))
  }

  /**
   * Remet une notification aux applis reliees. Elle reste en file tant qu'aucune
   * ne confirme l'avoir affichee. Vrai si une confirmation arrive dans le delai.
   */
  pushNote(note: PhoneNote, waitMs: number): Promise<boolean> {
    this.pruneNotes()
    const queued: QueuedNote = {
      id: randomBytes(6).toString("hex"),
      at: Date.now(),
      title: (note.title ?? "JARVIS").slice(0, 120),
      message: note.message.slice(0, 2000),
      priority: note.priority ?? 3,
      tags: (note.tags ?? []).slice(0, 5),
      image: note.image,
      mime: note.image ? note.mime ?? "image/jpeg" : undefined,
      actions: (note.actions ?? []).slice(0, 3).map((a) => ({ label: a.label, url: a.url, kind: a.kind ?? "view" })),
      shownAt: 0
    }
    this.notes.push(queued)
    const links = new Set([...this.pushers, ...this.notifiers])
    const data = this.noteEvent(queued)
    for (const link of links) link.write(data)
    if (!links.size || waitMs <= 0) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.noteWaiters.delete(queued.id)
        resolve(false)
      }, waitMs)
      this.noteWaiters.set(queued.id, (shown) => {
        clearTimeout(timer)
        this.noteWaiters.delete(queued.id)
        resolve(shown)
      })
    })
  }

  // ---------------------------------------------------------------- voix du telephone

  /** Derniere demande venue du telephone : c'est pour lui qu'on prepare la voix. */
  private lastPhoneAt = 0
  /**
   * Vrai entre une demande venue du telephone et le retour au repos : seules
   * les reponses de ce tour sont dites par le telephone. Le reste (remarque
   * spontanee, creation prete, alarme) lui arrive en notification, sans voix.
   */
  private phoneTurn = false
  /** Reponses en cours, decoupees en phrases au fil de l'eau. */
  private readonly speech = new Map<string, { buffer: string; said: number; direct: boolean }>()
  /** Liaisons des applis qui savent dire une reponse phrase par phrase (les plus anciennes attendent la reponse entiere). */
  private readonly speakers = new Set<ServerResponse>()
  /** Parmi elles, celles qui jouent la voix en flux (le son part pendant qu'il se fabrique). */
  private readonly streamers = new Set<ServerResponse>()
  private readonly voiceMemo = new Map<string, { at: number; audio: Promise<Buffer | null> }>()

  /** Signature de la voix reglee sur ce PC (rien de secret n'en sort) : elle change si la voix change. */
  private async voiceSig(): Promise<string> {
    try {
      return createHash("sha1").update(JSON.stringify(await currentVoiceSettings())).digest("hex").slice(0, 16)
    } catch {
      return ""
    }
  }

  /**
   * Son d'une phrase pour le telephone. Deux demandes de la meme phrase
   * partagent la meme synthese ; une phrase courte est gardee sur disque.
   */
  private async voice(text: string): Promise<Buffer | null> {
    const sig = await this.voiceSig()
    const key = createHash("sha1").update(sig + "\n" + text).digest("hex")
    const now = Date.now()
    const hit = this.voiceMemo.get(key)
    if (hit && now - hit.at < 120_000) return hit.audio
    const audio = (async () => {
      const keep = Boolean(sig) && text.length <= VOICE_KEEP_CHARS
      const file = join(VOICE_CACHE, key + ".mp3")
      if (keep) {
        const cached = await readFile(file).catch(() => null)
        if (cached?.length) return cached
      }
      const encoded = await this.speak(text)
      if (!encoded) return null
      const buffer = Buffer.from(encoded, "base64")
      if (keep) {
        void mkdir(VOICE_CACHE, { recursive: true })
          .then(() => writeFile(file, buffer))
          .then(() => this.trimVoiceCache())
          .catch(() => {})
      }
      return buffer
    })()
    this.voiceMemo.set(key, { at: now, audio })
    // Un echec ne se garde pas : la prochaine demande retentera.
    void audio.then((b) => { if (!b) this.voiceMemo.delete(key) }).catch(() => this.voiceMemo.delete(key))
    if (this.voiceMemo.size > 60) {
      for (const [k, v] of this.voiceMemo) if (now - v.at > 120_000) this.voiceMemo.delete(k)
    }
    return audio
  }

  private trimming = false
  /** Garde au plus 500 phrases sur disque (les plus anciennes partent). */
  private async trimVoiceCache() {
    if (this.trimming) return
    this.trimming = true
    try {
      const names = await readdir(VOICE_CACHE)
      if (names.length <= 500) return
      const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(VOICE_CACHE, name)).catch(() => null))?.mtimeMs ?? 0 })))
      dated.sort((a, b) => a.at - b.at)
      await Promise.all(dated.slice(0, names.length - 450).map((f) => unlink(join(VOICE_CACHE, f.name)).catch(() => {})))
    } catch {
      /* dossier absent : rien a ranger */
    } finally {
      this.trimming = false
    }
  }

  /** Une phrase complete : sa synthese part aussitot, et l'appli la recoit pour la dire sans attendre la suite. */
  private sayToPhone(id: string, sentence: string) {
    // Une longue phrase part en deux morceaux pour une appli qui joue la voix en flux.
    const parts = this.streamers.size ? speechChunks(sentence) : [sentence]
    for (const part of parts) this.sayPart(id, part)
  }

  private sayPart(id: string, text: string) {
    if (!text || !this.speakers.size) return
    // La synthese part tout de suite, dans la forme que l'appli demandera un instant plus tard.
    if (Date.now() - this.lastPhoneAt < 3 * 60_000) {
      if (this.streamers.size) void startStream(text.slice(0, 600)).then((stream) => (stream ? null : this.voice(text.slice(0, 600)))).catch(() => null)
      else void this.voice(text.slice(0, 600)).catch(() => null)
    }
    const data = `data: ${JSON.stringify({ type: "say", id, text, direct: true })}\n\n`
    for (const client of this.speakers) client.write(data)
  }

  /** Suit les reponses pour en tirer les phrases au fil de l'eau. Appele avant que l'evenement ne parte aux appareils. */
  private followSpeech(event: JarvisEvent) {
    if (event.type === "ack") {
      if (this.phoneTurn && this.natives.size && Date.now() - this.lastPhoneAt < 3 * 60_000) void this.voice(event.text.trim().slice(0, 600)).catch(() => null)
      return
    }
    if (event.type === "assistant_start") {
      this.speech.set(event.id, { buffer: "", said: 0, direct: this.phoneTurn })
      if (this.speech.size > 20) this.speech.delete(this.speech.keys().next().value as string)
      return
    }
    if (event.type === "assistant_delta") {
      const s = this.speech.get(event.id)
      if (!s || !s.direct) return
      s.buffer += event.delta
      for (;;) {
        const cut = sentenceEnd(s.buffer)
        if (cut < 0) break
        const sentence = s.buffer.slice(0, cut).trim()
        s.buffer = s.buffer.slice(cut).replace(/^\s+/, "")
        if (sentence) {
          s.said++
          this.sayToPhone(event.id, sentence)
        }
      }
      return
    }
    if (event.type === "assistant_end") {
      const s = this.speech.get(event.id)
      this.speech.delete(event.id)
      // Message qui ne repond pas a une demande du telephone : il ne le dit pas.
      if (s ? !s.direct : !this.phoneTurn) return
      if (s && s.said > 0) {
        // Le debut est deja parti : il ne reste que la fin.
        const rest = s.buffer.trim()
        if (rest) this.sayToPhone(event.id, rest)
        return
      }
      // Reponse arrivee d'un bloc (raccourci, scenario) : decoupee ici.
      for (const sentence of event.text.split(/(?<=[.!?…])\s+/)) if (sentence.trim()) this.sayToPhone(event.id, sentence.trim())
    }
  }

  private readonly history: JarvisEvent[] = []
  private status = "idle"
  private model = ""
  private ping: ReturnType<typeof setInterval> | null = null
  /** Demande Siri en attente : on collecte les reponses jusqu'au retour au repos. */
  private waiter: { texts: string[]; errors: string[]; done: (answer: string) => void } | null = null
  private asking: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly send: (text: string, voice?: boolean, phone?: boolean) => Promise<void>,
    private readonly interrupt: () => void,
    private readonly speak: (text: string) => Promise<string | null>,
    private readonly fixShot: () => Promise<Buffer | null>
  ) {}

  async start(): Promise<string | null> {
    knownServer = this
    // Deux liaisons :
    //  - en clair, uniquement sur Tailscale (qui chiffre deja tout) ou a l'adresse
    //    fixee par JARVIS_BIND sur le serveur de la maison ;
    //  - chiffree (TLS, certificat de ce poste), sur le reseau local, une fois
    //    qu'un autre poste de la maison a ete appaire.
    const bind = process.env.JARVIS_BIND || tailscaleIP()
    const lan = cfg().network.lan
    if (!bind && !lan) {
      console.warn("[jarvis] appareils : ni Tailscale ni reseau local ouvert, aucune ecoute")
      return null
    }
    const tokens = await loadTokens()
    this.token = tokens.token
    this.actionToken = tokens.actionToken
    if (bind && !this.server) {
      this.server = createServer(this.entry)
      await new Promise<void>((resolve, reject) => {
        this.server!.once("error", reject)
        this.server!.listen(PORT, bind, () => resolve())
      })
    }
    if (lan) await this.listenSecure()
    if (!this.started) {
      this.started = true
      this.ping = setInterval(() => {
        for (const client of this.clients) client.write(": ping\n\n")
      }, 25_000)
      // Liaisons de veille : un signe de vie tous les quarts d'heure, pour que l'appli sache la liaison vivante.
      this.watch = setInterval(() => {
        for (const link of this.pushers) link.write(": veille\n\n")
      }, 14 * 60_000)
      setShellPhone((action, args, timeoutMs) => this.phone(action, args, timeoutMs))
      setPhoneLink({
        deliver: (note, waitMs) => this.pushNote(note, waitMs),
        connected: () => this.pushers.size + this.notifiers.size > 0
      })
      // Un scenario cree ou supprime : le telephone recoit aussitot sa nouvelle liste.
      void import("./routines").then(({ onRoutinesChanged }) =>
        onRoutinesChanged(() => {
          void phoneScenarioList().then((list) => {
            const data = `data: ${JSON.stringify({ type: "scenarios", list })}\n\n`
            for (const client of this.natives) client.write(data)
          })
        })
      )
    }
    // Adresse annoncee aux appareils : la liaison Tailscale si elle existe, sinon la liaison chiffree.
    const base = bind ? `http://${bind}:${PORT}` : `https://${lanAddress() ?? "127.0.0.1"}:${SECURE_PORT}`
    currentUrl = `${base}/?k=${this.token}`
    activeServer = this
    actionBase = `${base}/action?t=${this.actionToken}`
    console.log("[jarvis] acces des appareils :", base)
    return currentUrl
  }

  /** Voir renewAccessKey. */
  async renewKey(): Promise<void> {
    const token = randomBytes(16).toString("hex")
    let stored: Record<string, unknown> = {}
    try {
      stored = JSON.parse((await readFile(CONFIG, "utf8")).replace(/^\uFEFF/, ""))
    } catch {
      /* fichier absent : recree ci-dessous */
    }
    await mkdir(DIR, { recursive: true })
    await writeFile(CONFIG, JSON.stringify({ ...stored, token }, null, 2), "utf8")
    this.token = token
    if (currentUrl) currentUrl = currentUrl.replace(/k=.*$/, `k=${token}`)
    // Les liaisons ouvertes avec l'ancienne cle sont coupees tout de suite.
    this.server?.closeAllConnections()
    this.secure?.closeAllConnections()
    this.clients.clear()
    // Les postes clients devront etre appaires de nouveau.
    patchConfig({ devices: cfg().devices.filter((d) => d.role !== "client") })
  }

  /** Voir refreshTailscaleAccess. */
  async listenTailscale(): Promise<void> {
    if (this.server || process.env.JARVIS_BIND) return
    const tail = tailscaleIP()
    if (!tail) return
    // Jamais demarre (ni Tailscale ni reseau local jusqu'ici) : demarrage complet.
    if (!this.started) {
      await this.start()
      return
    }
    const server = createServer(this.entry)
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(PORT, tail, () => resolve())
    })
    this.server = server
    console.log("[jarvis] appareils : ecoute ouverte sur Tailscale")
  }

  /** Voir accessLinks. */
  links(): { lan: string | null; tailscale: string | null } {
    const lan = lanAddress()
    const tail = tailscaleIP()
    return {
      lan: this.secure && lan ? `https://${lan}:${SECURE_PORT}/?k=${this.token}` : null,
      tailscale: this.server && tail ? `http://${tail}:${PORT}/?k=${this.token}` : null
    }
  }

  /** Point d'entree commun aux deux liaisons. */
  private readonly entry = (req: IncomingMessage, res: ServerResponse) => {
    void this.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, BASE_HEADERS)
      res.end()
    })
  }

  /** Ouvre la liaison chiffree du reseau local (sans effet si elle l'est deja). */
  private async listenSecure(): Promise<void> {
    if (this.secure) return
    const id = await identity()
    const server = createSecureServer({ cert: id.cert, key: id.key }, this.entry)
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(SECURE_PORT, "0.0.0.0", () => resolve())
    })
    this.secure = server
    console.log("[jarvis] appareils : liaison chiffree ouverte sur le reseau local, port", SECURE_PORT)
  }

  /** Voir openLanAccess : ouvre la liaison chiffree du reseau local et retient ce choix. */
  async openLan(): Promise<boolean> {
    if (!cfg().network.lan) patchConfig({ network: { lan: true } })
    try {
      // Jamais demarre (pas de Tailscale) : demarrage complet, maintenant possible.
      if (!this.started) return (await this.start()) !== null
      await this.listenSecure()
      return true
    } catch (error) {
      console.error("[jarvis] appareils : ouverture du reseau local impossible :", error)
      return false
    }
  }

  stop() {
    if (this.ping) clearInterval(this.ping)
    if (this.watch) clearInterval(this.watch)
    setPhoneLink(null)
    for (const client of this.clients) client.end()
    this.clients.clear()
    for (const link of this.pushers) link.end()
    this.pushers.clear()
    this.notifiers.clear()
    this.server?.close()
    this.secure?.close()
  }

  broadcast(event: JarvisEvent) {
    if (event.type === "user") this.phoneTurn = event.from === "phone"
    this.followSpeech(event)
    if (event.type === "state") this.status = event.status
    if (event.type === "model") this.model = event.name
    if (this.waiter) {
      if (event.type === "assistant_end" && event.text.trim()) this.waiter.texts.push(event.text.trim())
      if (event.type === "notice" && event.level === "error") this.waiter.errors.push(event.message)
      if (event.type === "state" && event.status === "idle" && (this.waiter.texts.length || this.waiter.errors.length)) {
        this.waiter.done((this.waiter.texts.length ? this.waiter.texts : this.waiter.errors).join(" "))
      }
    }
    // Un PC client est l'ecran de JARVIS : il recoit tout, comme le faisait sa propre fenetre.
    if (this.pcs.size) {
      const all = `data: ${JSON.stringify(event)}\n\n`
      for (const pc of this.pcs) pc.write(all)
    }
    if (!FORWARD.has(event.type)) return
    if (KEEP.has(event.type)) {
      // Un travail de l'atelier n'occupe qu'une place : son dernier etat.
      if (event.type === "forge") {
        const at = this.history.findIndex((h) => h.type === "forge" && h.job.id === event.job.id)
        if (at >= 0) this.history.splice(at, 1)
      }
      this.history.push(event)
      if (this.history.length > 40) this.history.shift()
    }
    // Fin du tour : ce qui suivra n'est plus une reponse a la demande du telephone.
    const direct = this.phoneTurn
    if (event.type === "state" && event.status === "idle") this.phoneTurn = false
    if (!this.clients.size) return
    // « direct » dit a l'appli si ce message repond a une demande faite depuis le telephone (elle ne parle que dans ce cas).
    const marked = event.type === "assistant_end" || event.type === "ack" ? { ...event, direct } : event
    const data = `data: ${JSON.stringify(marked)}\n\n`
    for (const client of this.clients) client.write(data)
  }

  /** Une demande a la fois : chaque reponse revient bien a celui qui l'a posee. */
  private ask(text: string): Promise<string> {
    const run = this.asking.then(
      () =>
        new Promise<string>((resolve) => {
          const timer = setTimeout(() => finish(), 50_000)
          let settled = false
          const finish = (answer?: string) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            const collected = this.waiter?.texts.join(" ")
            this.waiter = null
            resolve(answer ?? (collected || "Je travaille encore dessus, monsieur. La suite s'affichera sur l'ordinateur."))
          }
          this.waiter = { texts: [], errors: [], done: finish }
          this.send(text).catch(() => finish("Je n'ai pas pu transmettre l'ordre, monsieur."))
        })
    )
    this.asking = run.catch(() => undefined)
    return run
  }

  private authorized(_req: IncomingMessage, url: URL): boolean {
    return safeEqual(url.searchParams.get("k") ?? "", this.token)
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://jarvis")

    // Appairage d'un autre poste : il presente le code a six chiffres affiche
    // ici, et recoit la cle d'acces. Seule route ouverte sans cle ; le code ne
    // sert qu'une fois et s'annule apres cinq erreurs (voir pairing.ts).
    if (req.method === "POST" && url.pathname === "/pair") {
      const answer = (status: number, body: unknown) => {
        res.writeHead(status, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify(body))
      }
      let asked: { code?: unknown; role?: unknown; name?: unknown; cert?: unknown } = {}
      try {
        asked = JSON.parse(await readBody(req, 8000))
      } catch {
        return answer(400, { ok: false, error: "Demande illisible." })
      }
      const verdict = redeemCode(String(asked.code ?? ""))
      if (verdict === "closed") return answer(403, { ok: false, error: "Aucun appairage en cours. Sur le JARVIS principal, dites : « Jarvis, appaire un appareil »." })
      if (verdict === "wrong") return answer(403, { ok: false, error: "Code incorrect." })
      const name = String(asked.name ?? "PC").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 30) || "PC"
      const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "")
      // On retient le poste, pour pouvoir le lister et le retirer.
      const role = asked.role === "connector" ? ("connector" as const) : ("client" as const)
      patchConfig({
        devices: [...cfg().devices.filter((d) => !(d.name.toLowerCase() === name.toLowerCase() && d.role === role)), { name, role, address, pairedAt: new Date().toISOString() }]
      })
      if (asked.role === "connector") {
        const { registerConnector } = await import("./remote")
        const cert = typeof asked.cert === "string" && asked.cert.includes("BEGIN CERTIFICATE") ? asked.cert : undefined
        const agentToken = await registerConnector(name, address, cert)
        console.log("[jarvis] appairage : connecteur", name, address)
        return answer(200, { ok: true, agentToken, name: hostname() })
      }
      console.log("[jarvis] appairage : poste client", name, address)
      return answer(200, { ok: true, token: this.token, name: hostname() })
    }

    // Alerte d'un autre PC de monsieur (agent du PC fixe : sentinelle, surchauffe) : elle suit le meme chemin que les notres.
    if (req.method === "POST" && url.pathname === "/action" && url.searchParams.get("a") === "notify") {
      if (!safeEqual(url.searchParams.get("t") ?? "", this.actionToken)) {
        res.writeHead(401, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
        res.end("Acces refuse.")
        return
      }
      const body = JSON.parse((await readBody(req, 8 * 1024 * 1024)) || "{}") as Record<string, unknown>
      const message = String(body.message ?? "").trim()
      if (!message) {
        res.writeHead(400, BASE_HEADERS)
        res.end()
        return
      }
      const priority = Math.min(5, Math.max(1, Math.round(Number(body.priority) || 3))) as 1 | 2 | 3 | 4 | 5
      const image = typeof body.image === "string" && body.image ? Buffer.from(body.image, "base64") : undefined
      // Seuls nos propres boutons sont repris (aucune adresse etrangere dans une notification).
      const actions = (Array.isArray(body.actions) ? body.actions : [])
        .map((a) => a as { label?: unknown; url?: unknown })
        .filter((a) => typeof a.url === "string" && actionBase !== null && a.url.startsWith(actionBase))
        .map((a) => ({ label: String(a.label ?? "Action").slice(0, 30), url: String(a.url), kind: "http" as const }))
      // Prise en charge tout de suite : l'agent n'a pas a attendre la remise au telephone.
      void notify(message, {
        title: String(body.title ?? "JARVIS").slice(0, 120),
        priority,
        tags: (Array.isArray(body.tags) ? body.tags : []).map(String).slice(0, 5),
        ...(image && image.length > 100 ? { image } : {}),
        actions
      })
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end("ok")
      return
    }

    // Boutons de notification : cle dediee, liste fermee d'actions.
    if (url.pathname === "/action") {
      const action = url.searchParams.get("a") as MobileAction
      const allowed: MobileAction[] = ["sentinel-off", "deter", "snooze"]
      if (!safeEqual(url.searchParams.get("t") ?? "", this.actionToken) || !allowed.includes(action) || !this.onAction) {
        res.writeHead(401, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
        res.end("Acces refuse.")
        return
      }
      const message = await this.onAction(action)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end(message)
      return
    }

    // Morceaux du direct du portail : le lecteur video du telephone les demande sans la cle. Leur chemin
    // porte deja le jeton secret et ephemere de Home Assistant, verifie par lui (gateHls n'accepte que ces chemins).
    const hlsPiece = req.method === "GET" && /^\/portail\/hls\/[A-Za-z0-9_-]{16,}\//.test(url.pathname)
    if (!hlsPiece && !this.authorized(req, url)) {
      res.writeHead(401, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end("Acces refuse.")
      return
    }

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8" })
      res.end(MOBILE_PAGE)
      return
    }

    if (req.method === "GET" && url.pathname === "/fix.jpg") {
      const jpeg = await this.fixShot()
      if (!jpeg) {
        res.writeHead(503, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "image/jpeg", "content-length": jpeg.length })
      res.end(jpeg)
      return
    }

    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, {
        ...BASE_HEADERS,
        "content-type": "text/event-stream; charset=utf-8",
        connection: "keep-alive"
      })
      const native = url.searchParams.get("native") === "1"
      // L'appli elle-meme recoit en plus ses reglages fins et les scenarios
      // qu'elle peut jouer seule (elle les garde pour fonctionner sans le PC).
      const extra = native ? { tuning: await androidTuning(), scenarios: await phoneScenarioList(), voice: await this.voiceSig(), ear: await androidEar(), places: await (await import("./places")).placesForPhone() } : {}
      const hello = { type: "hello", status: this.status, model: this.model, history: this.history, ...extra }
      res.write(`data: ${JSON.stringify(hello)}\n\n`)
      // PC client : il a son propre flux complet (voir broadcast), il ne compte pas parmi les autres appareils.
      if (url.searchParams.get("pc") === "1") {
        this.pcs.add(res)
        const beat = setInterval(() => res.write(": vie\n\n"), 25_000)
        req.on("close", () => {
          clearInterval(beat)
          this.pcs.delete(res)
        })
        return
      }
      this.clients.add(res)
      if (native) {
        this.natives.add(res)
        // C'est a cette adresse que se joint la ligne de commande du telephone ; refermee par un redemarrage, elle se rouvre.
        notePhoneAddress(req.socket.remoteAddress, String(req.headers["user-agent"] ?? ""))
        setTimeout(() => void shellWake().catch(() => {}), 4_000)
      }
      const say = Number(url.searchParams.get("say") ?? "0")
      if (native && say >= 1) this.speakers.add(res)
      if (native && say >= 2) this.streamers.add(res)
      // L'appli sait afficher les notifications : celles qui l'attendaient partent tout de suite.
      if (native && url.searchParams.get("push") === "1") {
        this.notifiers.add(res)
        this.flushNotes(res)
        void phoneAppSeen()
      }
      req.on("close", () => {
        this.clients.delete(res)
        this.natives.delete(res)
        this.speakers.delete(res)
        this.streamers.delete(res)
        this.notifiers.delete(res)
      })
      return
    }

    // Liaison de veille de l'appli : les notifications y sont poussees, rien d'autre.
    if (req.method === "GET" && url.pathname === "/push") {
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/event-stream; charset=utf-8", connection: "keep-alive" })
      res.write(": veille\n\n")
      this.pushers.add(res)
      this.flushNotes(res)
      void phoneAppSeen()
      req.on("close", () => this.pushers.delete(res))
      return
    }

    // L'appli confirme les notifications qu'elle a affichees.
    if (req.method === "POST" && url.pathname === "/push/ack") {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}") as { ids?: unknown[] }
      for (const id of Array.isArray(body.ids) ? body.ids.map(String) : []) {
        const n = this.notes.find((x) => x.id === id)
        if (n && !n.shownAt) n.shownAt = Date.now()
        this.noteWaiters.get(id)?.(true)
      }
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Bouton ESSAYER des reglages de l'appli : une notification de demonstration, et si l'appli l'a bien affichee.
    if (req.method === "POST" && url.pathname === "/push/test") {
      const shown = await this.pushNote({ title: "JARVIS", message: "Essai réussi : les notifications de JARVIS arrivent ici, sans voix.", tags: ["bell"] }, 6_000)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ shown }))
      return
    }

    // Image jointe a une notification (photo de la sentinelle, creation).
    if (req.method === "GET" && url.pathname === "/push/image") {
      const n = this.notes.find((x) => x.id === url.searchParams.get("id"))
      if (!n?.image) {
        res.writeHead(404, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": n.mime ?? "image/jpeg", "content-length": n.image.length })
      res.end(n.image)
      return
    }

    // Capture d'ecran du telephone, que l'agent lira comme une image.
    if (req.method === "POST" && url.pathname === "/phone/shot") {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > 8 * 1024 * 1024) {
          res.writeHead(413, BASE_HEADERS)
          res.end()
          return
        }
        chunks.push(chunk as Buffer)
      }
      const jpeg = Buffer.concat(chunks)
      if (jpeg.length < 1000 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
        res.writeHead(400, BASE_HEADERS)
        res.end()
        return
      }
      const path = join(tmpdir(), "jarvis-telephone.jpg")
      await writeFile(path, jpeg)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ path }))
      return
    }

    // Salle de controle et demarrage de l'appli : etat reel de tous les systemes.
    if (req.method === "GET" && url.pathname === "/systems") {
      const { systems } = await import("./systems")
      const list = await systems({ model: this.model, status: this.status }, url.searchParams.get("fast") === "1" ? 1200 : 2500)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(list))
      return
    }
    // Traits de cote du monde pour le globe (telecharges une fois, puis en cache).
    if (req.method === "GET" && url.pathname === "/land") {
      const { landCompact } = await import("./systems")
      const data = await landCompact()
      res.writeHead(data ? 200 : 503, { ...BASE_HEADERS, "cache-control": "max-age=604800", "content-type": "application/json; charset=utf-8" })
      res.end(data ?? "[]")
      return
    }

    // Ordinateurs pilotables (PC JARVIS, PC fixe, et ceux ajoutes plus tard).
    if (req.method === "GET" && url.pathname === "/machines") {
      const { machines, machineOnline } = await import("./machines")
      const list = await machines()
      const out = await Promise.all(list.map(async (m) => ({ id: m.id, name: m.name, online: await machineOnline(m) })))
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(out))
      return
    }
    if (req.method === "GET" && url.pathname === "/pcshot") {
      const { machineShot } = await import("./machines")
      const jpeg = await machineShot(String(url.searchParams.get("id") ?? "")).catch(() => null)
      if (!jpeg) {
        res.writeHead(503, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "image/jpeg", "content-length": jpeg.length })
      res.end(jpeg)
      return
    }

    // Contexte du telephone : voiture (Bluetooth), arrivee a la maison (Wi-Fi).
    if (req.method === "POST" && url.pathname === "/context") {
      const body = JSON.parse((await readBody(req, 4096)) || "{}") as { event?: string; detail?: string }
      const event = String(body.event ?? "")
      if (/^(?:car_on|car_off|home_arrive|home_leave)$/.test(event)) void this.onContext?.(event, String(body.detail ?? "").slice(0, 120))
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Resume du moment (local, sans IA) : lignes de l'ecran de verrouillage, et avec
    // full=1 celles du widget « Tableau de bord » (meteo et sentinelle en plus).
    if (req.method === "GET" && url.pathname === "/glance") {
      const { glanceData } = await import("./glance")
      const data = await glanceData().catch(() => ({ lines: [] as string[], board: [] as string[] }))
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(url.searchParams.get("full") === "1" ? data : { lines: data.lines }))
      return
    }

    // Liste de choses a faire : lue par l'appli (GET), et modifiee du doigt (POST : add, done, undo, remove).
    if (url.pathname === "/todo" && (req.method === "GET" || req.method === "POST")) {
      const todo = await import("./todo")
      if (req.method === "POST") {
        const body = JSON.parse((await readBody(req, 4096)) || "{}") as { op?: string; id?: string; text?: string }
        const id = String(body.id ?? "")
        if (body.op === "add") {
          const added = todo.todoFromTyped(String(body.text ?? ""))
          if (added) await todo.addTodo(added)
        } else if (body.op === "done") await todo.setTodoDone(id, true)
        else if (body.op === "undo") await todo.setTodoDone(id, false)
        else if (body.op === "remove") await todo.removeTodo(id)
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(todo.todoView(await todo.todoItems())))
      return
    }

    // Camera du portail : page du direct, adresse du flux, et relais du flux HLS de Home Assistant.
    if (req.method === "GET" && url.pathname === "/portail") {
      const { gatePage } = await import("./gate-cam")
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8" })
      res.end(gatePage(this.token))
      return
    }
    if (req.method === "GET" && url.pathname === "/portail/stream") {
      const { gateStream } = await import("./gate-cam")
      const out = await gateStream().then((u) => ({ url: u }), (e: Error) => ({ error: e.message }))
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(out))
      return
    }
    if (req.method === "GET" && url.pathname.startsWith("/portail/hls/")) {
      const { gateHls } = await import("./gate-cam")
      const got = await gateHls("/api/hls/" + url.pathname.slice("/portail/hls/".length)).catch(() => ({ status: 502, type: "text/plain", body: Buffer.from("flux indisponible") }))
      res.writeHead(got.status, { ...BASE_HEADERS, "content-type": got.type, "cache-control": "no-store" })
      res.end(got.body)
      return
    }

    // Resultat d'une action de pilotage executee par le telephone.
    if (req.method === "POST" && url.pathname === "/phone/result") {
      const body = JSON.parse((await readBody(req, 256 * 1024)) || "{}") as { id?: string; ok?: boolean; text?: string }
      this.pending.get(String(body.id ?? ""))?.({ ok: body.ok !== false, text: String(body.text ?? "").slice(0, 60_000) })
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Notification d'un PC relie en client (photo de sentinelle, alerte du PC fixe) : remise au telephone
    // comme les notres. Ses boutons arrivent par leur nom et sont refaits ici, a l'adresse de ce serveur.
    if (req.method === "POST" && url.pathname === "/pc/notify") {
      const body = JSON.parse((await readBody(req, 8 * 1024 * 1024)) || "{}") as Record<string, unknown>
      const message = String(body.message ?? "").trim()
      if (!message) {
        res.writeHead(400, BASE_HEADERS)
        res.end()
        return
      }
      const allowed: MobileAction[] = ["sentinel-off", "deter", "snooze"]
      const actions = (Array.isArray(body.actions) ? body.actions : [])
        .map((a) => a as { label?: unknown; action?: unknown })
        .filter((a) => allowed.includes(a.action as MobileAction))
        .map((a) => ({ label: String(a.label ?? "Action").slice(0, 30), url: actionUrl(a.action as MobileAction), kind: "http" as const }))
        .filter((a): a is { label: string; url: string; kind: "http" } => a.url !== null)
      const image = typeof body.image === "string" && body.image ? Buffer.from(body.image, "base64") : undefined
      void notify(message, {
        title: String(body.title ?? "JARVIS").slice(0, 120),
        priority: Math.min(5, Math.max(1, Math.round(Number(body.priority) || 3))) as 1 | 2 | 3 | 4 | 5,
        tags: (Array.isArray(body.tags) ? body.tags : []).map(String).slice(0, 5),
        ...(image && image.length > 100 ? { image } : {}),
        actions
      })
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end("ok")
      return
    }

    // Appli Android : interface (toujours a jour, servie ici), page
    // d'installation, APK signe et numero de version pour la mise a jour.
    if (req.method === "GET" && url.pathname === "/app") {
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8" })
      res.end(ANDROID_PAGE)
      return
    }
    if (req.method === "GET" && url.pathname === "/android") {
      const base = `http://${String(req.headers.host ?? "")}`
      // Format « intent:// » : Chrome sur Android ouvre directement l'appli.
      const setup = `intent://setup?u=${encodeURIComponent(base)}&k=${encodeURIComponent(this.token)}#Intent;scheme=jarvis;package=fr.jarvis.mobile;end`
      const version = await androidVersion()
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8" })
      res.end(androidInstallPage(`/android.apk?k=${encodeURIComponent(this.token)}`, setup, version?.name ?? null))
      return
    }
    // Notes de mise a jour, version par version (reglages de l'appli, partie Nouveautes).
    if (req.method === "GET" && url.pathname === "/notes") {
      const { releaseNotes } = await import("./notes")
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(await releaseNotes()))
      return
    }
    if (req.method === "GET" && url.pathname === "/android/version") {
      const version = await androidVersion()
      res.writeHead(version ? 200 : 404, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end(JSON.stringify(version ?? {}))
      return
    }
    if (req.method === "GET" && url.pathname === "/android.apk") {
      const apk = await readFile(join(ANDROID_DIR, "jarvis.apk")).catch(() => null)
      if (!apk) {
        res.writeHead(404, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, {
        ...BASE_HEADERS,
        "content-type": "application/vnd.android.package-archive",
        "content-length": apk.length,
        "content-disposition": 'attachment; filename="JARVIS.apk"'
      })
      res.end(apk)
      return
    }

    // Appli Android : phrase dite apres « Jarvis » (WAV 16 kHz), retranscrite
    // ici avec Whisper exactement comme le micro du PC, puis transmise.
    if (req.method === "POST" && url.pathname === "/hear") {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > 4 * 1024 * 1024) {
          res.writeHead(413, BASE_HEADERS)
          res.end()
          return
        }
        chunks.push(chunk as Buffer)
      }
      const audio = Buffer.concat(chunks)
      this.lastPhoneAt = Date.now()
      // Le cerveau va reflechir quelques secondes : des liaisons s'ouvrent avec le service de voix pendant ce temps.
      if (this.streamers.size) warmVoice()
      const seconds = Math.max(0, (audio.length - 44) / 32000)
      const file = join(tmpdir(), `jarvis-phone-${Date.now() % 4}.wav`)
      let raw = ""
      let started = Date.now()
      // Un son quasi muet que le telephone n'a pas su lire non plus : inutile de le
      // confier a Whisper, qui met neuf secondes a inventer des mots sur du silence.
      let level = 0
      for (let i = 44; i + 1 < audio.length; i += 64) level += Math.abs(audio.readInt16LE(i))
      level /= Math.max(1, Math.floor((audio.length - 44) / 64))
      const mute = level < 120 && !String(url.searchParams.get("alt") ?? "").trim()
      if (!mute && audio.length > 44 + 3200 && audio.toString("ascii", 0, 4) === "RIFF") {
        await writeFile(file, audio)
        // Modele rapide (le modele precis prenait plus de 10 s sur ce PC a 2
        // coeurs). L'attente depend de la confiance du telephone dans sa propre
        // transcription : sure, on ne patiente pas ; douteuse (noms propres,
        // bruit), on laisse a Whisper le temps de finir, il se trompe bien moins.
        const conf = Number(url.searchParams.get("conf") ?? "0") || 0
        const altWords = String(url.searchParams.get("alt") ?? "").trim().split(/\s+/).filter(Boolean).length
        // (Une appli plus ancienne n'envoie pas sa confiance : on garde alors 4 s.)
        const patience = !url.searchParams.has("conf") ? 4000 : altWords < 2 ? 8000 : conf >= 0.85 ? 3000 : conf >= 0.7 ? 5000 : 8000
        started = Date.now()
        raw = await Promise.race([
          transcribe(file, seconds, "fast").catch(() => ""),
          new Promise<string>((r) => setTimeout(() => r(""), patience))
        ])
      }
      const stripJarvis = (s: string) => {
        // Variantes entendues : Jarvis, J'arvis, J'avise, Djarvis, Jarviss...
        // Le « j » est obligatoire (sinon « avis » ou « devis » seraient pris
        // pour le mot), et seuls les trois premiers mots sont examines.
        const wake = "(?:d?j['’]?\\s?a?r?vi[sz]+e?s?|jarvi)"
        const t = s.replace(new RegExp(`^\\W*(?:\\S+\\s+){0,2}?${wake}\\b[\\s,.;:!?]*`, "i"), "").trim() || s.trim()
        return new RegExp(`^${wake}[\\s,.;:!?]*$`, "i").test(t) ? "" : t
      }
      const alt = String(url.searchParams.get("alt") ?? "").slice(0, 500)
      // Whisper d'abord ; la transcription du telephone seulement si elle a du
      // sens (2 mots au moins), pour qu'un bruit n'aille jamais jusqu'a l'IA.
      let text = stripJarvis(raw)
      if (!text && alt.trim().split(/\s+/).length >= 2) text = stripJarvis(alt)
      if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 2) text = ""
      await appendFile(
        join(ANDROID_DIR, "app.log"),
        `${new Date().toLocaleTimeString("fr-FR")} [hear ${seconds.toFixed(1)}s, whisper ${((Date.now() - started) / 1000).toFixed(1)}s] whisper « ${raw} » telephone « ${alt} » -> « ${text} »\n`
      ).catch(() => {})
      // Contexte ajoute par le telephone (ex. : appel qu'il vient de refuser).
      const prefix = String(url.searchParams.get("prefix") ?? "").slice(0, 300)
      // Ordre simple (alarme, minuteur, lampe...) que le telephone n'avait pas reconnu dans sa propre
      // transcription : il l'execute lui-meme, tout de suite, et le cerveau n'est pas sollicite.
      const local = Boolean(text) && prefix === "" && !this.photoWaiting() && (await this.tryLocal(text))
      // Une photo jointe attend sa consigne : la phrase dite l'emporte a l'atelier.
      if (text && !local && !(prefix === "" && this.withPhoto(text))) void this.send(prefix ? `${text}\n${prefix}` : text, true, true)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ text, local }))
      return
    }

    // Oreille embarquee : sons d'essai que le telephone transcrit lui-meme, pour mesurer un modele sur le vrai appareil.
    if (req.method === "GET" && url.pathname === "/ear/samples") {
      const names = (await readdir(EAR_TEST_DIR).catch(() => [] as string[])).filter((n) => /^[\w.-]+\.wav$/.test(n)).sort()
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end(names.join("\n"))
      return
    }
    if (req.method === "GET" && url.pathname === "/ear/sample") {
      const name = String(url.searchParams.get("name") ?? "")
      const wav = /^[\w.-]+\.wav$/.test(name) ? await readFile(join(EAR_TEST_DIR, name)).catch(() => null) : null
      if (!wav) {
        res.writeHead(404, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "audio/wav", "content-length": wav.length })
      res.end(wav)
      return
    }

    // Son que le telephone a pris pour « Jarvis » (une seconde et demie, PCM 16 kHz) : garde pour regler l'ecoute.
    if (req.method === "POST" && url.pathname === "/wake/sample") {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > 200 * 1024) {
          res.writeHead(413, BASE_HEADERS)
          res.end()
          return
        }
        chunks.push(chunk as Buffer)
      }
      const pcm = Buffer.concat(chunks)
      if (pcm.length > 3200) {
        await this.keepWakeSample(pcm, url.searchParams.get("ok") === "1", String(url.searchParams.get("conf") ?? ""), String(url.searchParams.get("hiss") ?? "")).catch(() => {})
      }
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Scenario joue par le telephone seul : une ligne dans le journal, rien n'est relance.
    if (req.method === "POST" && url.pathname === "/scenario/ran") {
      const body = JSON.parse((await readBody(req, 4096)) || "{}") as { name?: string; said?: string }
      const name = String(body.name ?? "").slice(0, 80)
      if (name) this.onScenario?.(name, String(body.said ?? "").slice(0, 200))
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Journal de diagnostic de l'appli Android (evenements, jamais de son).
    if (req.method === "POST" && url.pathname === "/applog") {
      const body = JSON.parse((await readBody(req, 64 * 1024)) || "{}") as { device?: string; version?: string; lines?: unknown[] }
      const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 200).map((l) => String(l).slice(0, 300))
      if (lines.length) {
        await mkdir(ANDROID_DIR, { recursive: true }).catch(() => {})
        await appendFile(join(ANDROID_DIR, "app.log"), lines.map((l) => `${l}  [${String(body.version ?? "")}]`).join("\n") + "\n").catch(() => {})
      }
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    if (req.method === "POST" && url.pathname === "/send") {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}")
      const text = String(body?.text ?? "").trim().slice(0, 2000)
      // Phrase transcrite par le telephone lui-meme (oreille embarquee) : une ligne au journal, avec ce que
      // l'ecoute de veille avait compris, pour comparer les deux a l'usage.
      if (body?.ear && typeof body.ear === "object") {
        const ear = body.ear as { ms?: unknown; model?: unknown; vosk?: unknown }
        await appendFile(
          join(ANDROID_DIR, "app.log"),
          `${new Date().toLocaleTimeString("fr-FR")} [oreille du telephone, ${Number(ear.ms) || 0} ms, ${String(ear.model ?? "").slice(0, 40)}] « ${text.split("\n")[0].slice(0, 300)} » veille « ${String(ear.vosk ?? "").slice(0, 200)} »\n`
        ).catch(() => {})
      }
      // L'appli Android signale une phrase dite a voix haute (mot « Jarvis ») :
      // elle suit alors le meme chemin que le micro du PC.
      // body.phone : ordre tape dans l'appli Android, a executer sur le telephone.
      if (body?.phone === true) {
        this.lastPhoneAt = Date.now()
        if (this.streamers.size) warmVoice()
      }
      // Ordre simple ecrit dans l'appli (« minuteur 10 minutes ») : le telephone l'execute lui-meme.
      // (Une phrase dite a deja ete essayee sur place par le telephone : inutile de la lui rendre.)
      const local = Boolean(text) && body?.phone === true && body?.voice !== true && !this.photoWaiting() && (await this.tryLocal(text))
      if (text && !local && !(body?.phone === true && this.withPhoto(text))) void this.send(text, body?.voice === true, body?.phone === true)
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end('{"ok":true}')
      return
    }

    // Siri / Raccourcis : envoie l'ordre et renvoie la reponse en texte brut, a lire a voix haute.
    if (req.method === "POST" && url.pathname === "/ask") {
      const raw = (await readBody(req, 16 * 1024)).trim()
      let text = raw
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === "object") text = String(parsed.text ?? "")
      } catch {
        /* corps en texte brut */
      }
      text = text.trim().slice(0, 2000)
      const answer = text ? await this.ask(text) : "Je n'ai rien entendu, monsieur."
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
      res.end(answer)
      return
    }

    // Interprete : texte traduit + voix native de la langue cible.
    if (req.method === "POST" && url.pathname === "/translate") {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}") as { text?: string; from?: string; to?: string }
      const text = String(body.text ?? "").trim().slice(0, 1500)
      const from = String(body.from ?? "fr")
      const to = String(body.to ?? "en")
      if (!text || !(from in LANGUAGES) || !(to in LANGUAGES)) {
        res.writeHead(400, { ...BASE_HEADERS, "content-type": "application/json" })
        res.end('{"error":"requete invalide"}')
        return
      }
      try {
        const translated = await translate(text, from, to)
        const audio = await synthesizeIn(translated, to).catch(() => null)
        res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ text: translated, audio }))
      } catch (error) {
        res.writeHead(502, { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
      }
      return
    }

    // Photo de courrier (JPEG brut, deja reduit par la page).
    if (req.method === "POST" && url.pathname === "/letter") {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > 12 * 1024 * 1024) {
          res.writeHead(413, BASE_HEADERS)
          res.end()
          return
        }
        chunks.push(chunk as Buffer)
      }
      const jpeg = Buffer.concat(chunks)
      if (jpeg.length < 1000 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || !this.onLetter) {
        res.writeHead(400, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
        res.end("Image invalide.")
        return
      }
      void this.onLetter(jpeg, url.searchParams.get("phone") === "1")
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end('{"ok":true}')
      return
    }

    // Photo jointe dans l'appli : elle attend ici sa consigne (voir pendingPhoto).
    // POST = la deposer (clear=1 : la retirer) ; GET = attend-elle encore ?
    if (url.pathname === "/attach" && (req.method === "POST" || req.method === "GET")) {
      if (req.method === "POST" && url.searchParams.get("clear") === "1") this.pendingPhoto = null
      else if (req.method === "POST") {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += (chunk as Buffer).length
          if (size > 15 * 1024 * 1024) {
            res.writeHead(413, BASE_HEADERS)
            res.end()
            return
          }
          chunks.push(chunk as Buffer)
        }
        const image = Buffer.concat(chunks)
        const valid = image.length > 1000 && ((image[0] === 0xff && image[1] === 0xd8) || image.readUInt32BE(0) === 0x89504e47)
        if (!valid) {
          res.writeHead(400, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
          res.end("Image invalide.")
          return
        }
        this.pendingPhoto = { image, at: Date.now() }
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end(JSON.stringify({ pending: this.photoWaiting() }))
      return
    }

    // Atelier : photo (JPEG brut, deja reduite par la page) + consigne dans ?text=.
    if (req.method === "POST" && url.pathname === "/create") {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > 15 * 1024 * 1024) {
          res.writeHead(413, BASE_HEADERS)
          res.end()
          return
        }
        chunks.push(chunk as Buffer)
      }
      const image = Buffer.concat(chunks)
      const text = String(url.searchParams.get("text") ?? "").slice(0, 500)
      const valid = image.length > 1000 && ((image[0] === 0xff && image[1] === 0xd8) || image.readUInt32BE(0) === 0x89504e47)
      if (!valid || !this.onForge) {
        res.writeHead(400, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" })
        res.end("Image invalide.")
        return
      }
      this.pendingPhoto = null
      void this.onForge(image, text, url.searchParams.get("phone") === "1")
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end('{"ok":true}')
      return
    }

    // Creation de l'atelier (resultat, ou photo source avec src=1 ; dl=1 pour telecharger).
    if (req.method === "GET" && url.pathname === "/creation") {
      const { forgeFile } = await import("./forge")
      const id = String(url.searchParams.get("id") ?? "")
      const file = await forgeFile(id, url.searchParams.get("src") === "1")
      const data = file ? await readFile(file.path).catch(() => null) : null
      if (!file || !data) {
        res.writeHead(404, BASE_HEADERS)
        res.end()
        return
      }
      const headers: Record<string, string | number> = { ...BASE_HEADERS, "content-type": file.mime, "content-length": data.length }
      if (url.searchParams.get("dl") === "1") headers["content-disposition"] = `attachment; filename="jarvis-${id}.${file.path.split(".").pop()}"`
      // Lecture video par morceaux (Safari l'exige pour les MP4).
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""))
      if (range && file.mime.startsWith("video/")) {
        const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]))
        const end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
        res.writeHead(206, { ...headers, "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": end - start + 1 })
        res.end(data.subarray(start, end + 1))
        return
      }
      res.writeHead(200, { ...headers, "accept-ranges": "bytes" })
      res.end(data)
      return
    }

    if (req.method === "POST" && url.pathname === "/interrupt") {
      this.interrupt()
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/json" })
      res.end('{"ok":true}')
      return
    }

    // L'appli vient d'entendre « Jarvis » : des liaisons s'ouvrent deja avec le service de voix
    // (aucune synthese), pour que meme une reponse immediate soit dite sans attendre.
    if (req.method === "POST" && url.pathname === "/warm") {
      // L'appli dit si elle parlera (voix active) ; une appli plus ancienne n'appelle que dans ce cas.
      const body = JSON.parse((await readBody(req, 1024).catch(() => "")) || "{}") as { voice?: boolean }
      if (body.voice !== false) warmVoice()
      // Le telephone vient d'entendre « Jarvis » : le cerveau se tient pret pendant que monsieur parle.
      this.onWarm?.()
      res.writeHead(204, BASE_HEADERS)
      res.end()
      return
    }

    // Voix en flux pour l'appli : le son brut part vers le telephone pendant qu'il se fabrique.
    // 204 = flux impossible (autre moteur de voix, echec) : l'appli retombe sur /tts.
    if (req.method === "POST" && url.pathname === "/tts/stream") {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}")
      const text = String(body?.text ?? "").trim().slice(0, 600)
      const stream = text ? await startStream(text) : null
      if (stream) await firstSound(stream)
      if (!stream || !stream.bytes) {
        res.writeHead(204, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "application/octet-stream", "x-audio-rate": String(STREAM_RATE) })
      let sent = 0
      const pump = () => {
        while (sent < stream.chunks.length) res.write(stream.chunks[sent++])
        if (stream.done) {
          stream.listeners.delete(pump)
          res.end()
        }
      }
      stream.listeners.add(pump)
      res.on("close", () => stream.listeners.delete(pump))
      pump()
      return
    }

    if (req.method === "POST" && url.pathname === "/tts") {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || "{}")
      const text = String(body?.text ?? "").trim().slice(0, 600)
      // Le plus souvent la synthese est deja en route (lancee des la phrase connue), ou deja gardee.
      const buffer = text ? await this.voice(text) : null
      if (!buffer) {
        res.writeHead(204, BASE_HEADERS)
        res.end()
        return
      }
      res.writeHead(200, { ...BASE_HEADERS, "content-type": "audio/mpeg", "content-length": buffer.length })
      res.end(buffer)
      return
    }

    res.writeHead(404, BASE_HEADERS)
    res.end()
  }
}
