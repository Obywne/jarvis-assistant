import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { cfg } from "../core/config"
import type { PanelData } from "../shared/panel"

/**
 * Home Assistant : JARVIS pilote ce que Home Assistant connait deja.
 * Jeton longue duree stocke uniquement sur ce PC. Portail, serrures et
 * garage exigent une confirmation orale avant toute action.
 */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "homeassistant.json")
/** URL par defaut : celle de la config, sinon vide (a relier via l'assistant). */
const DEFAULT_URL = cfg().homeAssistant.url

type Config = { url: string; token: string }
export type HaState = { entity_id: string; state: string; attributes: Record<string, unknown> & { friendly_name?: string; device_class?: string } }

let config: Config | null | undefined

async function loadConfig(): Promise<Config | null> {
  if (config !== undefined) return config
  try {
    const parsed = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
    config = typeof parsed?.token === "string" && parsed.token.length > 20 ? { url: parsed.url || DEFAULT_URL, token: parsed.token } : null
  } catch {
    config = null
  }
  return config
}

export async function haConfigured(): Promise<boolean> {
  return Boolean(await loadConfig())
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const c = await loadConfig()
  if (!c) throw new Error("Home Assistant n'est pas encore relie")
  const res = await fetch(`${c.url}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(10_000)
  })
  if (res.status === 401) throw new Error("jeton Home Assistant refuse")
  if (!res.ok) throw new Error(`Home Assistant ${res.status}`)
  return (await res.json()) as T
}

/** Enregistre et verifie le jeton. */
export async function setToken(token: string, url = DEFAULT_URL): Promise<string> {
  const previous = config
  config = { url, token: token.trim() }
  try {
    const info = await api<{ message?: string }>("/api/")
    await mkdir(join(FILE, ".."), { recursive: true })
    await writeFile(FILE, JSON.stringify(config, null, 2), "utf8")
    const count = (await states()).length
    return `Home Assistant relie (${info.message ?? "API OK"}) : ${count} entites visibles.`
  } catch (error) {
    config = previous
    return `Jeton refuse : ${error instanceof Error ? error.message : String(error)}.`
  }
}

let cache: { list: HaState[]; at: number } | null = null

export async function states(force = false): Promise<HaState[]> {
  if (!force && cache && Date.now() - cache.at < 15_000) return cache.list
  const list = await api<HaState[]>("/api/states")
  cache = { list, at: Date.now() }
  return list
}

const CONTROLLABLE = ["light", "switch", "cover", "lock", "fan", "media_player", "climate", "script", "scene", "input_boolean", "button", "vacuum", "siren", "valve", "humidifier"]

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

const STOP = new Set("le la les l un une des du de d au aux a et en sur dans moi stp jarvis monsieur s il te plait vous plait est ce que quel quelle etat statut".split(" "))
const words = (s: string) => fold(s).split(" ").filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/s$/, "") : w))

export const nameOf = (s: HaState) => String(s.attributes.friendly_name ?? s.entity_id.split(".")[1].replace(/_/g, " "))

/** Equipement le plus proche des mots prononces (null si rien de net). */
export function findEntity(list: HaState[], text: string, domains = CONTROLLABLE): HaState | null {
  const asked = new Set(words(text))
  let best: { s: HaState; score: number } | null = null
  for (const s of list) {
    if (!domains.includes(s.entity_id.split(".")[0])) continue
    const name = new Set([...words(nameOf(s)), ...words(s.entity_id.split(".")[1].replace(/_/g, " "))])
    let common = 0
    for (const w of name) if (asked.has(w)) common++
    if (!common) continue
    const score = common / name.size + common * 0.1
    if (!best || score > best.score) best = { s, score }
  }
  return best && best.score >= 0.45 ? best.s : null
}

/** Ce qui ne doit jamais s'ouvrir sur un malentendu. */
export function sensitive(s: HaState): boolean {
  const domain = s.entity_id.split(".")[0]
  const cls = String(s.attributes.device_class ?? "")
  return domain === "lock" || (domain === "cover" && /gate|garage|door/.test(cls)) || /portail|garage|porte|serrure|gate|lock/i.test(`${s.entity_id} ${nameOf(s)}`)
}

export type Intent = "on" | "off" | "open" | "close" | "toggle"

export const HA_INTENT: [RegExp, Intent][] = [
  [/^(?:ouvre|l[eè]ve|d[ée]verrouille)\b/i, "open"],
  [/^(?:ferme|baisse|verrouille)\b/i, "close"],
  [/^(?:allume|active|d[ée]marre|lance|mets\s+en\s+marche)\b/i, "on"],
  [/^(?:[ée]teins|coupe|d[ée]sactive|arr[eê]te)\b/i, "off"],
  [/^(?:bascule|inverse|appuie\s+sur|d[ée]clenche)\b/i, "toggle"]
]

export function intentOf(text: string): Intent | null {
  const clean = text.trim().replace(/^(?:jarvis[\s,]+)?(?:peux[-\s]tu\s+|tu\s+peux\s+)?/i, "")
  return HA_INTENT.find(([re]) => re.test(clean))?.[1] ?? null
}

function service(s: HaState, intent: Intent): { domain: string; service: string } | null {
  const domain = s.entity_id.split(".")[0]
  switch (domain) {
    case "cover":
      return { domain, service: intent === "open" || intent === "on" ? "open_cover" : intent === "close" || intent === "off" ? "close_cover" : "toggle" }
    case "lock":
      return { domain, service: intent === "open" || intent === "on" ? "unlock" : "lock" }
    case "valve":
      return { domain, service: intent === "open" || intent === "on" ? "open_valve" : "close_valve" }
    case "button":
      return { domain, service: "press" }
    case "scene":
    case "script":
      return { domain, service: "turn_on" }
    case "vacuum":
      return { domain, service: intent === "off" || intent === "close" ? "return_to_base" : "start" }
    case "media_player":
      return { domain, service: intent === "off" || intent === "close" ? "turn_off" : intent === "toggle" ? "media_play_pause" : "turn_on" }
    default:
      return { domain, service: intent === "open" || intent === "on" ? "turn_on" : intent === "close" || intent === "off" ? "turn_off" : "toggle" }
  }
}

const VERB: Record<Intent, string> = { on: "allumé", off: "éteint", open: "ouvert", close: "fermé", toggle: "actionné" }

export async function act(s: HaState, intent: Intent): Promise<string> {
  const call = service(s, intent)
  if (!call) return `Je ne sais pas actionner ${nameOf(s)}.`
  await api(`/api/services/${call.domain}/${call.service}`, { method: "POST", body: JSON.stringify({ entity_id: s.entity_id }) })
  cache = null
  return `${nameOf(s)} : ${call.domain === "button" || call.domain === "scene" || call.domain === "script" ? "c'est fait" : VERB[intent]}, monsieur.`
}

const STATE_FR: Record<string, string> = {
  on: "allumé", off: "éteint", open: "ouvert", closed: "fermé", opening: "en cours d'ouverture", closing: "en cours de fermeture",
  locked: "verrouillé", unlocked: "déverrouillé", unavailable: "indisponible", unknown: "inconnu", playing: "en lecture", paused: "en pause",
  idle: "au repos", home: "à la maison", not_home: "absent"
}

export const stateFr = (s: HaState) => {
  const unit = s.attributes.unit_of_measurement ? ` ${String(s.attributes.unit_of_measurement)}` : ""
  return STATE_FR[s.state] ?? `${s.state}${unit}`
}

export async function overview(): Promise<{ speech: string; panel: PanelData }> {
  const list = await states(true)
  const usable = list.filter((s) => CONTROLLABLE.includes(s.entity_id.split(".")[0]) && s.state !== "unavailable")
  const lit = usable.filter((s) => s.entity_id.startsWith("light.") && s.state === "on")
  const open = usable.filter((s) => (s.entity_id.startsWith("cover.") && s.state !== "closed") || (s.entity_id.startsWith("lock.") && s.state === "unlocked"))
  return {
    speech:
      `${usable.length} équipements pilotables, monsieur.` +
      (lit.length ? ` Allumé : ${lit.map(nameOf).slice(0, 4).join(", ")}.` : " Aucune lumière allumée.") +
      (open.length ? ` Ouvert : ${open.map(nameOf).join(", ")}.` : ""),
    panel: {
      title: "MAISON",
      subtitle: "Home Assistant",
      blocks: [
        {
          type: "table",
          head: ["EQUIPEMENT", "TYPE", "ETAT"],
          rows: usable
            .sort((a, b) => a.entity_id.localeCompare(b.entity_id))
            .slice(0, 60)
            .map((s) => [nameOf(s), s.entity_id.split(".")[0], stateFr(s)])
        }
      ]
    }
  }
}
