import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { events } from "./calendar"
import { lastCreation } from "./forge"
import { parcels } from "./packages"
import { remotePresence, remoteStatus } from "./remote"
import { describe, getLocation } from "./weather"
import { todoGlance } from "./todo"

/**
 * Resume pour le telephone : quelques lignes utiles, calculees en local
 * (aucune IA), gardees 5 minutes en cache.
 * - `lines` : l'ecran de verrouillage (rendez-vous, colis, creation, PC fixe) ;
 * - `board` : le widget « Tableau de bord », qui ajoute la meteo du moment et
 *   la sentinelle, avec des accents (les lignes de l'ecran de verrouillage
 *   gardent leur forme d'origine).
 */
export type Glance = { lines: string[]; board: string[] }

let cached: { at: number; data: Glance } | null = null
let weather: { at: number; line: string } | null = null

/** Chaque source a son delai : un PC fixe muet ou une liaison lente ne retiennent pas les autres lignes. */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([work.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))])
}

/** Meteo du moment au lieu regle (Open-Meteo, sans cle), gardee 20 minutes. */
async function weatherLine(): Promise<string | null> {
  if (weather && Date.now() - weather.at < 20 * 60_000) return weather.line
  const { lat, lon, city } = getLocation()
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`, {
    signal: AbortSignal.timeout(6000)
  })
  if (!res.ok) return null
  const now = ((await res.json()) as { current?: { temperature_2m?: number; weather_code?: number } }).current
  if (typeof now?.temperature_2m !== "number") return null
  const sky = typeof now.weather_code === "number" ? describe(now.weather_code).toLowerCase() : ""
  const line = `${city} : ${Math.round(now.temperature_2m)} °C${sky ? `, ${sky}` : ""}`
  weather = { at: Date.now(), line }
  return line
}

/** Sentinelle armee ou non, lue dans son etat garde sur disque (voir sentinel.ts). */
async function sentinelState(): Promise<{ local: boolean; fix: boolean }> {
  const file = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "sentinel", "state.json")
  const state = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, "")) as { local?: boolean; fix?: boolean }
  return { local: state.local === true, fix: state.fix === true }
}

/**
 * Les choses a faire de monsieur passent en tete. Elles sont lues a chaque
 * fois (un fichier local), hors de la mise en reserve : une tache dictee ou
 * cochee se voit tout de suite.
 */
async function withTodo(data: Glance): Promise<Glance> {
  const line = await todoGlance().catch(() => "")
  return line ? { lines: [line, ...data.lines], board: [line, ...data.board].slice(0, 5) } : data
}

export async function glanceData(): Promise<Glance> {
  if (cached && Date.now() - cached.at < 5 * 60_000) return withTodo(cached.data)
  const now = new Date()

  // Le PC fixe : son agent repond en general en moins d'une seconde. S'il tarde, la raison
  // de son silence est cherchee en meme temps (allume mais coupe de Tailscale, ou eteint).
  const agent = remoteStatus().then((status) => Boolean(status), () => null as boolean | null)
  const silent = Promise.race([agent, new Promise<"lent">((resolve) => setTimeout(() => resolve("lent"), 1500))]).then((quick) => (quick === true ? null : remotePresence().catch(() => null)))

  const [next, list, job, fixOn, presence, sky, guard] = await Promise.all([
    within(
      (async () => {
        const until = new Date(now.getTime() + 36 * 3600_000)
        return (await events(now, until)).filter((e) => !e.allDay && e.start.getTime() > now.getTime()).sort((a, b) => a.start.getTime() - b.start.getTime())[0] ?? null
      })(),
      9000
    ),
    within(parcels(false), 9000),
    within(lastCreation(), 3000),
    within(agent, 7000),
    within(silent, 8000),
    within(weatherLine(), 7000),
    within(sentinelState(), 2000)
  ])

  const lines: string[] = []
  const board: string[] = []

  if (next) {
    const sameDay = next.start.toDateString() === now.toDateString()
    const hour = next.start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    const line = `${sameDay ? "Aujourd'hui" : "Demain"} ${hour} : ${next.title}`
    lines.push(line)
    board.push(line)
  }

  if (list) {
    const today = list.filter((p) => p.status === "aujourdhui").length
    const relay = list.filter((p) => p.status === "relais").length
    const moving = list.filter((p) => p.status === "expedie").length
    if (today) {
      lines.push(`${today} colis livre${today > 1 ? "s" : ""} aujourd'hui`)
      board.push(`${today} colis livré${today > 1 ? "s" : ""} aujourd'hui`)
    }
    if (relay) {
      lines.push(`${relay} colis en point relais`)
      board.push(`${relay} colis en point relais`)
    }
    if (!today && !relay && moving) {
      lines.push(`${moving} colis en route`)
      board.push(`${moving} colis en route`)
    }
  }

  if (job?.endedAt && Date.now() - job.endedAt < 3 * 3600_000) {
    lines.push(`Creation prete : ${job.label}`)
    board.push(`Création prête : ${job.label}`)
  }

  if (sky) board.push(sky)

  // Muet ne veut pas dire eteint : quand l'agent du PC fixe ne repond pas, on dit ce qu'on a trouve.
  if (fixOn) {
    lines.push("PC fixe allume")
    board.push("PC fixe allumé")
  } else if (presence?.state === "reseau-prive") {
    lines.push("PC fixe allume, Tailscale coupe")
    board.push("PC fixe allumé, Tailscale coupé")
  } else if (presence?.state === "session") {
    lines.push("PC fixe allume, session fermee")
    board.push("PC fixe allumé, session fermée")
  } else if (presence) {
    lines.push("PC fixe eteint")
    board.push("PC fixe éteint ou en veille")
  } else board.push("PC fixe : pas de réponse")

  if (guard) {
    // Une sentinelle armee sur un PC injoignable ne veille pas : on le dit.
    const where = [guard.local ? "ce PC" : "", guard.fix ? (fixOn ? "PC fixe" : "PC fixe injoignable") : ""].filter(Boolean)
    board.push(where.length ? `Sentinelle armée (${where.join(", ")})` : "Sentinelle au repos")
  }

  const data = { lines, board: board.slice(0, 5) }
  cached = { at: Date.now(), data }
  return withTodo(data)
}

/** Lignes de l'ecran de verrouillage (forme d'origine, gardee pour les anciennes versions de l'appli). */
export async function glance(): Promise<string[]> {
  return (await glanceData()).lines
}
