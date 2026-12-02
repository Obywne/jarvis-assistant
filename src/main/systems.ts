import { mkdir, readFile, writeFile } from "node:fs/promises"
import { cpus, freemem, homedir, hostname, totalmem, uptime } from "node:os"
import { join } from "node:path"
import { cfg } from "../core/config"
import { haConfigured, states } from "./ha"
import { agentFetch, remoteExec, remoteHealth, remotePresence, remoteStatus, type FixHealth } from "./remote"

/**
 * Etat reel de tous les systemes que JARVIS connait, pour la « salle de
 * controle » et le demarrage de l'appli mobile. Aucune valeur inventee : un
 * systeme non relie ou injoignable est annonce comme tel.
 *
 * Chaque sonde garde son dernier resultat ; un appel renvoie tout de suite ce
 * qui est connu et rafraichit en arriere-plan ce qui a vieilli.
 */
export type SystemInfo = {
  id: string
  name: string
  /** ok = en ligne, warn = a surveiller, off = eteint ou injoignable, unknown = non relie ou pas encore verifie. */
  state: "ok" | "warn" | "off" | "unknown"
  status: string
  lines: string[]
}

type Probe = { at: number; value: SystemInfo; busy: boolean; ttl: number; run: () => Promise<SystemInfo> }

const pending = (id: string, name: string): SystemInfo => ({ id, name, state: "unknown", status: "VERIFICATION", lines: [] })

async function cpuLoad(): Promise<number> {
  const snap = () => cpus().reduce((acc, c) => ({ idle: acc.idle + c.times.idle, total: acc.total + c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle }), { idle: 0, total: 0 })
  const a = snap()
  await new Promise((r) => setTimeout(r, 220))
  const b = snap()
  const total = b.total - a.total
  return total > 0 ? Math.round(100 * (1 - (b.idle - a.idle) / total)) : 0
}

async function local(): Promise<SystemInfo> {
  const cpu = await cpuLoad()
  const mem = Math.round(100 * (1 - freemem() / totalmem()))
  return {
    id: "jarvis",
    name: "PC JARVIS",
    state: cpu > 92 ? "warn" : "ok",
    status: "EN LIGNE",
    lines: [`CPU ${cpu} %`, `MEMOIRE ${mem} %`, `ACTIF DEPUIS ${Math.round(uptime() / 3600)} H`, hostname().toUpperCase()]
  }
}

let fixOnline = false

async function fix(): Promise<SystemInfo> {
  const [status, health, comfy] = await Promise.all([
    remoteStatus().catch(() => null),
    remoteHealth().catch(() => null) as Promise<FixHealth | null>,
    agentFetch("/comfy/ping", {}, 5000).then((r) => Boolean(r?.ok)).catch(() => false)
  ])
  fixOnline = Boolean(status)
  if (!status) {
    // Muet ne veut pas dire eteint : on regarde s'il repond ailleurs avant de l'annoncer.
    const presence = await remotePresence().catch(() => null)
    if (presence?.state === "reseau-prive") return { id: "fix", name: "PC FIXE", state: "warn", status: "ALLUME, TAILSCALE COUPE", lines: ["REPOND SUR LE RESEAU DE LA MAISON", "SESSION WINDOWS A OUVRIR"] }
    if (presence?.state === "session") return { id: "fix", name: "PC FIXE", state: "warn", status: "ALLUME, SESSION FERMEE", lines: ["AGENT JARVIS ARRETE", "SESSION WINDOWS A OUVRIR"] }
    return { id: "fix", name: "PC FIXE", state: "off", status: "ETEINT OU EN VEILLE", lines: [] }
  }
  const lines: string[] = []
  if (health?.gpu) lines.push(`GPU ${Math.round(health.gpu.temp)} °C · ${health.gpu.util} %`)
  if (health) lines.push(`CPU ${health.cpu} % · MEM ${health.mem} %`)
  if (status.gaming) lines.push(`EN JEU : ${(status.game ?? "?").toUpperCase()}`)
  lines.push(comfy ? "ATELIER PRET" : "ATELIER ARRETE")
  if (health) lines.push(`ACTIF DEPUIS ${Math.round(health.uptimeHours)} H`)
  const hot = Boolean(health?.gpu && health.gpu.temp >= 83)
  return { id: "fix", name: "PC FIXE", state: hot ? "warn" : "ok", status: status.gaming ? "EN JEU" : "EN LIGNE", lines }
}

/** Le serveur n'est joignable que depuis le reseau de la maison : le PC fixe sert de relais. */
async function server(): Promise<SystemInfo> {
  const base = { id: "serveur", name: "SERVEUR" }
  const coreLan = cfg().core.lan
  if (!fixOnline) return { ...base, state: "unknown", status: "INCONNU", lines: ["LE PC FIXE SERT DE RELAIS", "IL EST INJOIGNABLE"] }
  const script =
    `$c = New-Object Net.Sockets.TcpClient; try { if ($c.ConnectAsync('${coreLan}', 8777).Wait(1500)) { 'coeur-ok' } else { 'coeur-non' } } catch { 'coeur-non' } finally { $c.Dispose() }`
  const result = await remoteExec(script).catch(() => null)
  if (!result) return { ...base, state: "unknown", status: "INCONNU", lines: [] }
  return /coeur-ok/.test(result.output)
    ? { ...base, state: "ok", status: "COEUR ACTIF", lines: [coreLan, "CERVEAU NON ACTIVE"] }
    : { ...base, state: "off", status: "INJOIGNABLE", lines: [coreLan] }
}

async function house(): Promise<SystemInfo> {
  const base = { id: "maison", name: "MAISON" }
  if (!(await haConfigured().catch(() => false))) return { ...base, state: "unknown", status: "NON RELIEE", lines: ["HOME ASSISTANT A BRANCHER"] }
  try {
    const list = await states()
    const on = (prefix: string) => list.filter((s) => s.entity_id.startsWith(prefix) && s.state === "on").length
    const locked = list.filter((s) => s.entity_id.startsWith("lock.") && s.state === "locked").length
    const locks = list.filter((s) => s.entity_id.startsWith("lock.")).length
    const lines = [`${on("light.")} LUMIERES ALLUMEES`, `${on("switch.")} PRISES ACTIVES`]
    if (locks) lines.push(`${locked} / ${locks} SERRURES FERMEES`)
    return { ...base, state: "ok", status: "RELIEE", lines }
  } catch {
    return { ...base, state: "off", status: "INJOIGNABLE", lines: [] }
  }
}

const probes: Record<string, Probe> = {
  jarvis: { at: 0, value: pending("jarvis", "PC JARVIS"), busy: false, ttl: 4_000, run: local },
  fix: { at: 0, value: pending("fix", "PC FIXE"), busy: false, ttl: 8_000, run: fix },
  serveur: { at: 0, value: pending("serveur", "SERVEUR"), busy: false, ttl: 60_000, run: server },
  maison: { at: 0, value: pending("maison", "MAISON"), busy: false, ttl: 20_000, run: house }
}

const jobs = new Map<Probe, Promise<void>>()

/** Lance la sonde, ou renvoie la mesure deja en cours. */
function refresh(probe: Probe): Promise<void> {
  const running = jobs.get(probe)
  if (running) return running
  probe.busy = true
  const job = probe
    .run()
    .then((value) => {
      probe.value = value
      probe.at = Date.now()
    })
    .catch(() => undefined)
    .finally(() => {
      probe.busy = false
      jobs.delete(probe)
    })
  jobs.set(probe, job)
  return job
}

/** Etat des systemes ; attend au plus `waitMs` les sondes qui n'ont encore rien donne. */
export async function systems(brain: { model: string; status: string }, waitMs = 2500): Promise<SystemInfo[]> {
  const now = Date.now()
  const fresh: Promise<void>[] = []
  let fixJob: Promise<void> = jobs.get(probes.fix) ?? Promise.resolve()
  for (const id of ["jarvis", "fix", "maison"]) {
    const p = probes[id]
    if (now - p.at > p.ttl) {
      const job = refresh(p)
      if (id === "fix") fixJob = job
      if (!p.at) fresh.push(job)
    }
  }
  // Le serveur passe par le PC fixe : on attend sa mesure, et on reessaie
  // sans delai si le serveur etait « inconnu » alors que le fixe repond.
  const srv = probes.serveur
  if (now - srv.at > srv.ttl || (srv.value.state === "unknown" && fixOnline)) {
    const job = fixJob.then(() => refresh(srv))
    if (!srv.at) fresh.push(job)
  }
  if (fresh.length) await Promise.race([Promise.all(fresh), new Promise((r) => setTimeout(r, waitMs))])

  const name = (brain.model.split("/").pop() ?? "").split(" ")[0].replace(/-free$/i, "").toUpperCase()
  const cerveau: SystemInfo = {
    id: "cerveau",
    name: "CERVEAU",
    state: name ? (brain.status === "error" ? "off" : "ok") : "unknown",
    status: name || "INCONNU",
    // Les cerveaux de secours sont ceux de la chaine qui ne sont pas en service.
    lines: [
      brain.status === "thinking" ? "ANALYSE EN COURS" : brain.status === "error" ? "EN ERREUR" : "PRET",
      "SECOURS : " + ["SONNET", "DEEPSEEK", "GLM"].filter((b) => !name.includes(b)).join(", ")
    ]
  }
  return [probes.jarvis.value, probes.fix.value, probes.serveur.value, probes.maison.value, cerveau]
}

// ---------------------------------------------------------------- cotes du globe

const LAND_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json"
const LAND_FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "land-110m.compact.json")
let land: string | null = null

/**
 * Traits de cote du monde, en version compacte (listes [lon, lat, lon, lat...]),
 * pour le globe de l'appli mobile. Telecharge une seule fois, puis garde sur disque.
 */
export async function landCompact(): Promise<string | null> {
  if (land) return land
  try {
    land = await readFile(LAND_FILE, "utf8")
    return land
  } catch {
    /* pas encore en cache */
  }
  try {
    const res = await fetch(LAND_URL, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const topo = (await res.json()) as { arcs: [number, number][][]; transform?: { scale: [number, number]; translate: [number, number] } }
    const [sx, sy] = topo.transform?.scale ?? [1, 1]
    const [tx, ty] = topo.transform?.translate ?? [0, 0]
    const lines: number[][] = []
    for (const arc of topo.arcs) {
      let x = 0
      let y = 0
      const pts: number[] = []
      arc.forEach(([dx, dy], i) => {
        x += dx
        y += dy
        // Un point sur deux suffit a cette echelle ; le dernier ferme toujours le trait.
        if (i % 2 === 0 || i === arc.length - 1) pts.push(Math.round((x * sx + tx) * 10) / 10, Math.round((y * sy + ty) * 10) / 10)
      })
      if (pts.length >= 4) lines.push(pts)
    }
    land = JSON.stringify(lines)
    await mkdir(join(LAND_FILE, ".."), { recursive: true })
    await writeFile(LAND_FILE, land, "utf8")
    return land
  } catch {
    return null
  }
}
