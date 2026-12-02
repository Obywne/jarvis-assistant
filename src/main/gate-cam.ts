import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { JarvisEvent } from "../shared/types"

/**
 * Camera du portail (sonnette BoifunCam, plateforme Meari), vue par le Home
 * Assistant du serveur et son integration CloudEdge / Meari.
 *
 * - Alerte : quand la sonnette detecte quelqu'un (ou qu'on sonne), JARVIS
 *   envoie une notification sur le telephone avec la photo du moment et un
 *   bouton « Voir en direct ». Sans voix, comme toutes ses notifications.
 * - Direct : une page servie par JARVIS lit le flux video de Home Assistant
 *   (HLS), relaye par JARVIS lui-meme : rien d'autre a ouvrir sur le reseau,
 *   et la page marche partout ou le telephone joint JARVIS.
 *
 * La camera dort sur batterie : elle est reveillee a chaque demande de direct.
 */
type HaConfig = { url: string; token: string }

const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "homeassistant.json")
/** Deux alertes a moins de ce delai n'en font qu'une (la camera envoie plusieurs evenements par passage). */
const QUIET_MS = 90_000

let config: HaConfig | null = null
async function ha(): Promise<HaConfig | null> {
  if (config) return config
  try {
    const parsed = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
    if (typeof parsed?.token === "string" && typeof parsed?.url === "string") config = { url: parsed.url.replace(/\/+$/, ""), token: parsed.token }
  } catch {
    /* Home Assistant non relie */
  }
  return config
}

async function rest(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<Response> {
  const c = await ha()
  if (!c) throw new Error("Home Assistant non relie")
  return fetch(c.url + path, {
    ...init,
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs)
  })
}

/** Les entites de la sonnette : sa camera, son capteur de mouvement, son bouton de reveil. */
type Gate = { camera: string; motion: string | null; wake: string | null; battery: string | null }
let gate: Gate | null = null

export async function findGate(): Promise<Gate | null> {
  if (gate) return gate
  const states = (await (await rest("/api/states")).json()) as { entity_id: string; attributes: Record<string, unknown> }[]
  // La camera Meari porte son numero de serie (sn_num) ; ses autres entites partagent le meme prefixe.
  const cam = states.find((s) => s.entity_id.startsWith("camera.") && typeof s.attributes.sn_num === "string")
  if (!cam) return null
  const base = cam.entity_id.replace(/^camera\./, "").replace(/_camera$/, "")
  const has = (id: string) => (states.some((s) => s.entity_id === id) ? id : null)
  gate = { camera: cam.entity_id, motion: has(`binary_sensor.${base}_motion`), wake: has(`button.${base}_wake_camera`), battery: has(`sensor.${base}_battery`) }
  return gate
}

/** Reveille la camera (elle dort sur batterie). */
export async function wakeGate(): Promise<void> {
  const g = await findGate()
  if (g?.wake) await rest("/api/services/button/press", { method: "POST", body: JSON.stringify({ entity_id: g.wake }) }).catch(() => null)
}

/** Photo du portail (JPEG) : la derniere image de la camera, rafraichie si elle vient d'etre reveillee. */
export async function gatePhoto(fresh = false): Promise<Buffer | null> {
  const g = await findGate()
  if (!g) return null
  if (fresh) {
    await wakeGate()
    await new Promise((r) => setTimeout(r, 6000))
  }
  const res = await rest(`/api/camera_proxy/${g.camera}`, {}, 40_000)
  if (!res.ok) return null
  return Buffer.from(await res.arrayBuffer())
}

/** Batterie de la sonnette, en pour cent (ou null). */
export async function gateBattery(): Promise<number | null> {
  const g = await findGate()
  if (!g?.battery) return null
  const s = (await (await rest(`/api/states/${g.battery}`)).json()) as { state?: string }
  const n = Number(s.state)
  return Number.isFinite(n) ? n : null
}

// ---------------------------------------------------------------- flux en direct

type Ws = { send(data: string): void; close(): void; onmessage: ((m: { data: string }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null }
const WS = (globalThis as unknown as { WebSocket: new (url: string) => Ws }).WebSocket

/** Une demande au canal temps reel de Home Assistant (ouvre, s'authentifie, demande, ferme). */
async function haCall(message: Record<string, unknown>, timeoutMs = 30_000): Promise<any> {
  const c = await ha()
  if (!c) throw new Error("Home Assistant non relie")
  return new Promise((resolve, reject) => {
    const ws = new WS(c.url.replace(/^http/, "ws") + "/api/websocket")
    const timer = setTimeout(() => {
      ws.close()
      reject(new Error("Home Assistant ne repond pas"))
    }, timeoutMs)
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.type === "auth_required") return ws.send(JSON.stringify({ type: "auth", access_token: c.token }))
      if (d.type === "auth_invalid") return reject(new Error("jeton Home Assistant refuse"))
      if (d.type === "auth_ok") return ws.send(JSON.stringify({ id: 1, ...message }))
      if (d.type === "result" && d.id === 1) {
        clearTimeout(timer)
        ws.close()
        if (d.success) resolve(d.result)
        else reject(new Error(d.error?.message ?? "refus de Home Assistant"))
      }
    }
    ws.onerror = () => {
      clearTimeout(timer)
      reject(new Error("liaison avec Home Assistant impossible"))
    }
  })
}

/** Adresse HLS du direct (chemin sur Home Assistant), camera reveillee. */
export async function gateStream(): Promise<string> {
  const g = await findGate()
  if (!g) throw new Error("camera du portail introuvable dans Home Assistant")
  await wakeGate()
  const result = await haCall({ type: "camera/stream", entity_id: g.camera, format: "hls" }, 45_000)
  if (typeof result?.url !== "string") throw new Error("flux indisponible")
  return result.url
}

/** Relais du flux HLS : la page du direct lit /portail/hls/..., JARVIS le prend chez Home Assistant. */
export async function gateHls(path: string): Promise<{ status: number; type: string; body: Buffer }> {
  if (!/^\/api\/hls\/[A-Za-z0-9_.\/-]+$/.test(path) || path.includes("..")) return { status: 400, type: "text/plain", body: Buffer.from("chemin refuse") }
  const res = await rest(path, {}, 30_000)
  return { status: res.status, type: res.headers.get("content-type") ?? "application/octet-stream", body: Buffer.from(await res.arrayBuffer()) }
}

/** Page du direct, ouverte sur le telephone ou le PC. Le flux est relaye par JARVIS (meme adresse, meme cle). */
export function gatePage(key: string): string {
  const k = encodeURIComponent(key)
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Portail</title><style>
html,body{margin:0;height:100%;background:#020a10;color:#8fe9ff;font:14px system-ui,sans-serif}
#v{width:100%;height:100%;object-fit:contain;background:#000}
#s{position:fixed;left:12px;top:10px;letter-spacing:.12em;text-transform:uppercase;font-size:12px;text-shadow:0 0 6px #00c8ff}
</style></head><body><video id="v" autoplay muted playsinline controls></video><div id="s">PORTAIL · réveil de la caméra...</div>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js"></script>
<script>
var v = document.getElementById("v"), s = document.getElementById("s")
fetch("/portail/stream?k=${k}").then(function (r) { return r.json() }).then(function (d) {
  if (!d.url) { s.textContent = "PORTAIL · " + (d.error || "flux indisponible"); return }
  var src = "/portail/hls" + d.url.replace(/^\\/api\\/hls/, "") + "?k=${k}"
  if (window.Hls && Hls.isSupported()) {
    var h = new Hls({ xhrSetup: function (x, url) { if (url.indexOf("k=") < 0) x.open("GET", url + (url.indexOf("?") < 0 ? "?" : "&") + "k=${k}", true) } })
    h.loadSource(src); h.attachMedia(v)
  } else v.src = src
  v.addEventListener("playing", function () { s.textContent = "PORTAIL · EN DIRECT" })
  setTimeout(function () { if (v.readyState < 2) s.textContent = "PORTAIL · la caméra se réveille, un instant..." }, 8000)
}).catch(function () { s.textContent = "PORTAIL · JARVIS ne répond pas" })
</script></body></html>`
}

// ---------------------------------------------------------------- alertes

let watching = false
let lastAlert = 0

/**
 * Surveille la sonnette : chaque detection (personne, visiteur, mouvement) devient
 * une notification sur le telephone avec la photo et le lien du direct, et un
 * message sur l'ecran du PC. Se reconnecte seule a Home Assistant.
 */
export function watchGate(
  alert: (text: string, type: string, photo: Buffer | null) => Promise<void>,
  log: (line: string) => void
): void {
  if (watching) return
  watching = true
  const connect = async () => {
    const c = await ha()
    const g = c ? await findGate().catch(() => null) : null
    if (!c || !g?.motion) {
      setTimeout(connect, 5 * 60_000)
      return
    }
    const ws = new WS(c.url.replace(/^http/, "ws") + "/api/websocket")
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.type === "auth_required") return ws.send(JSON.stringify({ type: "auth", access_token: c.token }))
      if (d.type === "auth_ok") {
        log("[portail] surveillance de la sonnette active (" + g.motion + ")")
        return ws.send(JSON.stringify({ id: 1, type: "subscribe_trigger", trigger: { platform: "state", entity_id: g.motion, to: "on" } }))
      }
      if (d.type === "event" && d.id === 1) {
        const to = d.event?.variables?.trigger?.to_state
        const type = String(to?.attributes?.motion_type ?? "")
        log(`[portail] detection : ${type || "mouvement"}`)
        if (Date.now() - lastAlert < QUIET_MS) return
        lastAlert = Date.now()
        const visitor = /visitor|call|bell|ring|sonn/i.test(type)
        const human = /human|person|face|body/i.test(type)
        const text = visitor ? "On sonne au portail." : human ? "Quelqu'un au portail." : "Mouvement au portail."
        void gatePhoto(false)
          .catch(() => null)
          .then((photo) => alert(text, type, photo))
          .catch(() => {})
      }
    }
    ws.onclose = () => setTimeout(connect, 15_000)
    ws.onerror = () => {}
  }
  void connect()
}

/**
 * Ouvre le direct sur le telephone. Android interdit a une appli en arriere-plan d'ouvrir une page :
 * la ligne de commande du telephone le peut, elle passe en premier ; le pilotage de l'appli sert de secours.
 */
export async function openGateOnPhone(live: string): Promise<{ ok: boolean; text: string }> {
  const { shellRun } = await import("./phone-shell")
  const q = String.fromCharCode(39)
  const shell = await shellRun("am start -a android.intent.action.VIEW -d " + q + live + q, 15_000, false).catch(() => ({ ok: false, out: "" }))
  if (shell.ok && !/Error/i.test(shell.out)) return { ok: true, text: "ouvert" }
  const { phoneCommand } = await import("./mobile")
  return phoneCommand("lien", [live], 20_000)
}

/** « Montre-moi le portail », « qui sonne au portail ? » */
export const GATE_SHOW = /\b(?:montre|montres|montrez|affiche|affiches|fais(?:-|\s)moi voir|fais voir|ouvre|regarde)\b.{0,20}\b(?:portail|sonnette|cam[ée]ra du portail|entr[ée]e)\b|\bqui (?:est|sonne|y a-t-il|il y a) (?:au|devant le|a la) (?:portail|porte|sonnette)\b/i

export type { JarvisEvent }
