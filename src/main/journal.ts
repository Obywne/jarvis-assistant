import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { PanelData } from "../shared/panel"
import { events } from "./calendar"
import { mailSummary } from "./mailsummary"
import { parcels } from "./packages"
import { remoteGames } from "./remote"
import { fr } from "./fr"

/** Journal de bord : une entree par jour, conservee sur ce PC. */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "journal.json")

export type Entry = {
  date: string
  events: string[]
  mails: { count: number; from: string[] }
  games: { game: string; minutes: number; maxGpu: number | null }[]
  delivered: string[]
}

export const JOURNAL = fr(/\b(?:qu['’]est[-\s]ce\s+que\s+j['’]ai\s+fait|j['’]ai\s+fait\s+quoi|ma\s+journ[ée]e\s+(?:de|d['’])|journal(?:\s+de\s+bord)?)\b/i)

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"]
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"]
const key = (d: Date) => d.toLocaleDateString("sv-SE")
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** « hier », « mardi », « le 3 novembre », « aujourd'hui » : le jour vise (passe). */
export function journalDay(text: string): Date {
  const today = startOf(new Date())
  const t = text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  if (/avant[-\s]hier/.test(t)) return new Date(today.getTime() - 2 * 86_400_000)
  if (/\bhier\b/.test(t)) return new Date(today.getTime() - 86_400_000)
  const dated = /\b(\d{1,2})\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b/.exec(t)
  if (dated) {
    const d = new Date(today.getFullYear(), MOIS.indexOf(dated[2]), Number(dated[1]))
    return d > today ? new Date(d.getFullYear() - 1, d.getMonth(), d.getDate()) : d
  }
  const weekday = /\b(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)\b/.exec(t)
  if (weekday) {
    const back = (today.getDay() - JOURS.indexOf(weekday[1]) + 7) % 7 || 7
    return new Date(today.getTime() - back * 86_400_000)
  }
  return today
}

async function load(): Promise<Record<string, Entry>> {
  try {
    return JSON.parse(await readFile(FILE, "utf8"))
  } catch {
    return {}
  }
}

const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`)

/** Releve de la journee en cours (rendez-vous, mails, jeu, colis). */
export async function buildToday(): Promise<Entry> {
  const today = startOf(new Date())
  const [agenda, mails, games, parcelList] = await Promise.all([
    events(today, new Date(today.getTime() + 86_400_000)).catch(() => []),
    mailSummary(Math.max(1, Math.ceil((Date.now() - today.getTime()) / 3_600_000))).catch(() => null),
    remoteGames(1).catch(() => null),
    parcels().catch(() => [])
  ])
  return {
    date: key(today),
    events: agenda.map((e) => `${e.allDay ? "journee" : e.start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} ${e.title}`),
    mails: { count: mails?.count ?? 0, from: mails ? [...new Set(mails.text.split("\n").map((l) => l.split(" : ")[0]).filter(Boolean))].slice(0, 5) : [] },
    games: games ?? [],
    delivered: parcelList.filter((p) => p.status === "livre" && p.at >= today.getTime()).map((p) => p.merchant)
  }
}

export async function saveToday(): Promise<void> {
  const all = await load()
  const entry = await buildToday()
  all[entry.date] = entry
  await mkdir(join(FILE, ".."), { recursive: true })
  await writeFile(FILE, JSON.stringify(all, null, 2), "utf8")
}

export async function journalReply(text: string): Promise<{ speech: string; panel: PanelData }> {
  const day = journalDay(text)
  const isToday = key(day) === key(startOf(new Date()))
  const label = isToday ? "aujourd'hui" : `${JOURS[day.getDay()]} ${day.getDate()} ${MOIS[day.getMonth()]}`
  let entry = isToday ? await buildToday() : (await load())[key(day)]
  let partial = false
  if (!entry) {
    // Pas de journal ce jour-la : on reconstitue ce que l'agenda sait.
    const agenda = await events(day, new Date(day.getTime() + 86_400_000)).catch(() => [])
    entry = { date: key(day), events: agenda.map((e) => e.title), mails: { count: 0, from: [] }, games: [], delivered: [] }
    partial = true
  }
  const parts: string[] = []
  if (entry.events.length) parts.push(`au programme : ${entry.events.map((e) => e.replace(/^\S+\s/, "")).slice(0, 3).join(", ")}`)
  if (!partial) parts.push(entry.mails.count ? `${entry.mails.count} mail${entry.mails.count > 1 ? "s" : ""} important${entry.mails.count > 1 ? "s" : ""}` : "aucun mail important")
  const played = entry.games.reduce((s, g) => s + g.minutes, 0)
  if (played) parts.push(`${hm(played)} de jeu, surtout ${entry.games[0].game}`)
  if (entry.delivered.length) parts.push(`colis livré : ${entry.delivered.join(", ")}`)
  const speech = parts.length
    ? `${label[0].toUpperCase() + label.slice(1)}, monsieur : ${parts.join(" ; ")}.${partial ? " Je n'avais pas encore de journal ce jour-là, seul votre agenda me renseigne." : ""}`
    : `Rien de notable ${label}, monsieur${partial ? ", et je n'avais pas encore de journal ce jour-là" : ""}.`
  return {
    speech,
    panel: {
      title: "JOURNAL DE BORD",
      subtitle: label.toUpperCase(),
      blocks: [
        { type: "heading", text: "AGENDA" },
        entry.events.length ? { type: "list", items: entry.events } : { type: "text", text: "Rien", dim: true },
        ...(partial ? [] : [{ type: "heading" as const, text: "MAILS" }, { type: "text" as const, text: entry.mails.count ? `${entry.mails.count} importants : ${entry.mails.from.join(", ")}` : "Aucun mail important", dim: !entry.mails.count }]),
        ...(entry.games.length
          ? [{ type: "heading" as const, text: "JEU" }, { type: "table" as const, head: ["JEU", "DUREE", "GPU MAX"], rows: entry.games.map((g) => [g.game, hm(g.minutes), g.maxGpu ? `${Math.round(g.maxGpu)} C` : "-"]) }]
          : []),
        ...(entry.delivered.length ? [{ type: "heading" as const, text: "COLIS LIVRES" }, { type: "list" as const, items: entry.delivered }] : [])
      ]
    }
  }
}
