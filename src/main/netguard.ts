import { execFile } from "node:child_process"
import { reverse } from "node:dns/promises"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir, networkInterfaces } from "node:os"
import { join } from "node:path"
import type { PanelData } from "../shared/panel"
import { fr } from "./fr"

/**
 * Gardien du Wi-Fi : recense les appareils du reseau local de la maison.
 * Le premier releve sert de reference ; ensuite, tout appareil inconnu est
 * signale. Rien ne sort du reseau local.
 */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "network.json")

export type Device = { mac: string; ip: string; host?: string; name?: string; known: boolean; firstSeen: number; lastSeen: number }
type Store = { baseline: boolean; baselineAt?: number; devices: Record<string, Device> }

/** Les premieres 24 h, les appareils qui sortent de veille completent la reference sans alerte. */
const LEARNING_MS = 24 * 3_600_000

// Pas de \b apres une lettre accentuee : en JavaScript, « é » n'est pas un caractere de mot.
export const WHO_IS_ON = fr(/\b(?:qui\s+est\s+(?:connect[ée]|sur\s+(?:le\s+)?(?:wi-?fi|r[ée]seau))|appareils?\s+(?:connect[ée]s?|du\s+(?:wi-?fi|r[ée]seau))|(?:mon\s+)?r[ée]seau\s+(?:wi-?fi|de\s+la\s+maison))(?![a-zà-ÿ])/i)
export const APPROVE = fr(/\b(?:approuve|valide|autorise|accepte)\b.{0,20}\b(?:appareils?|nouveaux?)(?![a-zà-ÿ])/i)
export const NAME_DEVICE = fr(/\b(?:l['’]appareil|appareil)\s+(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{2}(?:[-:][0-9a-f]{2}){5})\s+(?:c['’]est|est|s['’]appelle|=)\s+(?:la\s+|le\s+|l['’]|mon\s+|ma\s+)?(.{2,40})$/i)

let store: Store | null = null

async function load(): Promise<Store> {
  if (store) return store
  try {
    store = JSON.parse(await readFile(FILE, "utf8"))
  } catch {
    store = { baseline: false, devices: {} }
  }
  return store!
}

async function save() {
  await mkdir(join(FILE, ".."), { recursive: true })
  await writeFile(FILE, JSON.stringify(store, null, 2), "utf8")
}

/** Reseau local de la maison (hors Tailscale) : adresse de ce PC et prefixe /24. */
function lan(): { self: string; prefix: string } | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("100.") || a.address.startsWith("169.254")) continue
      if (/^(?:192\.168|10\.|172\.(?:1[6-9]|2\d|3[01]))/.test(a.address)) return { self: a.address, prefix: a.address.split(".").slice(0, 3).join(".") }
    }
  }
  return null
}

const run = (cmd: string, args: string[], timeout = 3000) =>
  new Promise<string>((resolve) => execFile(cmd, args, { windowsHide: true, timeout, encoding: "utf8" }, (_e, out) => resolve(String(out ?? ""))))

/** Reveille la table ARP : un ping court vers chaque adresse du /24. */
async function sweep(prefix: string) {
  const ips = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`)
  for (let i = 0; i < ips.length; i += 48) {
    await Promise.all(ips.slice(i, i + 48).map((ip) => run("ping", ["-n", "1", "-w", "350", ip], 2000)))
  }
}

async function hostname(ip: string): Promise<string | undefined> {
  try {
    const names = await Promise.race([reverse(ip), new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error("delai")), 1500))])
    return names[0]?.replace(/\.(?:home|lan|local|box)$/i, "")
  } catch {
    return undefined
  }
}

/** Une adresse MAC « privee » (aleatoire) est typique d'un telephone recent. */
const randomized = (mac: string) => /^[0-9a-f][26ae]/i.test(mac)

export async function scan(): Promise<{ fresh: Device[]; total: number; firstRun: boolean }> {
  const net = lan()
  if (!net) return { fresh: [], total: 0, firstRun: false }
  const data = await load()
  await sweep(net.prefix)
  const table = await run("arp", ["-a", "-N", net.self], 8000)
  const now = Date.now()
  const fresh: Device[] = []
  for (const line of table.split(/\r?\n/)) {
    const m = /^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})\s+(\S+)/i.exec(line)
    if (!m || !m[1].startsWith(`${net.prefix}.`)) continue
    const mac = m[2].toLowerCase()
    if (mac === "ff-ff-ff-ff-ff-ff" || mac.startsWith("01-00-5e") || m[1].endsWith(".255")) continue
    const existing = data.devices[mac]
    if (existing) {
      existing.ip = m[1]
      existing.lastSeen = now
      continue
    }
    data.baselineAt ??= now
    const learning = !data.baseline || now - data.baselineAt < LEARNING_MS
    const device: Device = { mac, ip: m[1], host: await hostname(m[1]), known: learning, firstSeen: now, lastSeen: now }
    data.devices[mac] = device
    if (!learning) fresh.push(device)
  }
  const firstRun = !data.baseline
  data.baseline = true
  data.baselineAt ??= now
  await save()
  return { fresh, total: Object.keys(data.devices).length, firstRun }
}

export function deviceLabel(d: Device): string {
  return d.name ?? d.host ?? (randomized(d.mac) ? `telephone ou tablette (${d.ip})` : d.ip)
}

export async function approveAll(): Promise<string> {
  const data = await load()
  const pending = Object.values(data.devices).filter((d) => !d.known)
  for (const d of pending) d.known = true
  await save()
  return pending.length ? `${pending.length} appareil${pending.length > 1 ? "s" : ""} approuvé${pending.length > 1 ? "s" : ""}, monsieur.` : "Aucun appareil en attente, monsieur."
}

export async function nameDevice(id: string, name: string): Promise<string> {
  const data = await load()
  const d = Object.values(data.devices).find((x) => x.ip === id || x.mac === id.toLowerCase().replace(/:/g, "-"))
  if (!d) return `Je ne connais pas l'appareil ${id}, monsieur.`
  d.name = name.trim().replace(/[.!]+$/, "")
  d.known = true
  await save()
  return `C'est noté : ${d.ip} est « ${d.name} ».`
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000)
  return m < 15 ? "en ligne" : m < 120 ? `il y a ${m} min` : m < 2880 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`
}

export async function networkReply(): Promise<{ speech: string; panel: PanelData }> {
  await scan().catch(() => null)
  const devices = Object.values((await load()).devices).sort((a, b) => b.lastSeen - a.lastSeen)
  const online = devices.filter((d) => Date.now() - d.lastSeen < 15 * 60_000)
  const unknown = devices.filter((d) => !d.known)
  return {
    speech:
      `${online.length} appareil${online.length > 1 ? "s" : ""} connecté${online.length > 1 ? "s" : ""} en ce moment, monsieur.` +
      (unknown.length ? ` ${unknown.length} inconnu${unknown.length > 1 ? "s" : ""} : ${unknown.slice(0, 3).map(deviceLabel).join(", ")}. Dites « approuve les nouveaux appareils » s'ils sont à vous.` : " Tous sont connus."),
    panel: {
      title: "RESEAU DE LA MAISON",
      subtitle: `${online.length} en ligne, ${devices.length} connus au total`,
      blocks: [
        {
          type: "table",
          head: ["APPAREIL", "ADRESSE", "ETAT", "STATUT"],
          rows: devices.map((d) => [deviceLabel(d), d.ip, ago(d.lastSeen), d.known ? "connu" : "INCONNU"])
        },
        { type: "text", text: "Pour nommer un appareil : « l'appareil 192.168.1.42 c'est la console ».", dim: true }
      ]
    }
  }
}
