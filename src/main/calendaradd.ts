import { googleAccess } from "./google"
import { fr } from "./fr"

/** Ajout d'un rendez-vous dans Google Agenda, en langage naturel. */

export const ADD_EVENT = /^(?:ajoute|cr[ée]e|note|mets|programme|planifie)\s+(?:moi\s+)?(?:un\s+|une\s+|le\s+|la\s+)?(?:(rendez[-\s]vous|rdv|[ée]v[ée]nement|r[ée]union)\s+)?(.+)$/i
// Il faut une heure ou un jour pour que ce soit bien un rendez-vous (et pas « ajoute du lait »).
const HAS_WHEN = fr(/\b(?:\d{1,2}\s*h|\d{1,2}:\d{2}|midi|minuit|demain|apr[èe]s[-\s]demain|aujourd['’]hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|le\s+\d{1,2})\b/i)

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"]
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"]
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")

export type Parsed = { title: string; start: Date; end: Date; allDay: boolean; location?: string }

export function parseEvent(text: string): Parsed | null {
  // Alarmes, reveils et rappels ont leur propre circuit.
  if (/\b(?:alarme|r[ée]veil|r[ée]veille|rappel|rappelle|minuteur|timer|chrono)\b/i.test(text)) return null
  const parts = ADD_EVENT.exec(text.trim().replace(/[.!]+$/, ""))
  const body = parts?.[2]
  if (!body || !HAS_WHEN.test(body)) return null
  const noun = parts[1] && /r[ée]union/i.test(parts[1]) ? "Réunion" : "Rendez-vous"
  let rest = ` ${body} `
  const take = (re: RegExp) => {
    const m = re.exec(fold(rest))
    if (!m) return null
    rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length)
    return m
  }

  const today = new Date()
  let day = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  let dayFound = false
  let m = take(/\s(?:pour\s+)?apres[-\s]demain\s/)
  if (m) {
    day = new Date(day.getTime() + 2 * 86_400_000)
    dayFound = true
  } else if ((m = take(/\s(?:pour\s+)?demain\s/))) {
    day = new Date(day.getTime() + 86_400_000)
    dayFound = true
  } else if ((m = take(/\s(?:pour\s+)?aujourd'?hui\s/))) {
    dayFound = true
  } else if ((m = take(/\s(?:le\s+)?(?:(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+)?(\d{1,2})(?:er)?\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?\s/))) {
    day = new Date(m[4] ? Number(m[4]) : today.getFullYear(), MOIS.indexOf(m[3]), Number(m[2]))
    if (!m[4] && day < new Date(today.getFullYear(), today.getMonth(), today.getDate())) day.setFullYear(day.getFullYear() + 1)
    dayFound = true
  } else if ((m = take(/\s(?:ce\s+|le\s+)?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?:\s+prochain)?\s/))) {
    const diff = (JOURS.indexOf(m[1]) - today.getDay() + 7) % 7 || 7
    day = new Date(day.getTime() + diff * 86_400_000)
    dayFound = true
  } else if ((m = take(/\s(?:le\s+)(\d{1,2})(?:er)?\s/))) {
    day = new Date(today.getFullYear(), today.getMonth(), Number(m[1]))
    if (day < new Date(today.getFullYear(), today.getMonth(), today.getDate())) day.setMonth(day.getMonth() + 1)
    dayFound = true
  }

  let hour: number | null = null
  let minute = 0
  if ((m = take(/\s(?:a\s+|vers\s+|pour\s+)?(\d{1,2})\s*(?:h|heures?|:)\s*(\d{2})?\s/))) {
    hour = Number(m[1])
    minute = m[2] ? Number(m[2]) : 0
  } else if ((m = take(/\s(?:a\s+)?midi(?:\s+et\s+demi)?\s/))) {
    hour = 12
    minute = /demi/.test(m[0]) ? 30 : 0
  }
  if (hour !== null && (hour > 23 || minute > 59)) return null
  if (!dayFound && hour === null) return null
  // Une heure deja passee aujourd'hui, sans jour precise : c'est pour demain.
  if (!dayFound && hour !== null && new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute) < today) {
    day = new Date(day.getTime() + 86_400_000)
  }

  // Ce qui reste apres la date et l'heure : « dentiste à Lyon », « chez Paul ».
  let location: string | undefined
  // Le lieu est apres le DERNIER « à / au / en » ; « chez quelqu'un » reste dans le titre.
  const place = /^(.*)\s(?:à|a|au|aux|en)\s+(\S.*?)\s*$/i.exec(rest)
  if (place && !/\bchez\s*$/i.test(place[1])) {
    rest = place[1] + " "
    location = place[2]
  }

  const base = rest
    .replace(/\s+/g, " ")
    .replace(/^\s*(?:pour|de|du|d'|avec)\s+/i, "")
    .trim()
  const chezTitle = !base
    ? noun
    : /^chez\b/i.test(base) || noun === "Réunion"
      ? `${noun} ${base}`
      : base[0].toUpperCase() + base.slice(1)

  if (hour === null) {
    return { title: chezTitle, start: day, end: new Date(day.getTime() + 86_400_000), allDay: true, location }
  }
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute)
  return { title: chezTitle, start, end: new Date(start.getTime() + 60 * 60_000), allDay: false, location }
}

const ymd = (d: Date) => d.toLocaleDateString("sv-SE")

export async function createEvent(event: Parsed): Promise<{ id: string; link?: string }> {
  const body: Record<string, unknown> = {
    summary: event.title,
    location: event.location,
    reminders: { useDefault: true },
    start: event.allDay ? { date: ymd(event.start) } : { dateTime: event.start.toISOString(), timeZone: "Europe/Paris" },
    end: event.allDay ? { date: ymd(event.end) } : { dateTime: event.end.toISOString(), timeZone: "Europe/Paris" }
  }
  const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
    method: "POST",
    headers: { authorization: `Bearer ${await googleAccess()}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`Google Agenda a refusé (${res.status})`)
  const data = (await res.json()) as { id: string; htmlLink?: string }
  return { id: data.id, link: data.htmlLink }
}

export async function deleteEvent(id: string): Promise<void> {
  await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${await googleAccess()}` },
    signal: AbortSignal.timeout(20_000)
  })
}

export function describeEvent(e: Parsed): string {
  const day = e.start.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })
  const at = e.allDay ? "toute la journée" : `à ${e.start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")}`
  return `${e.title}, ${day} ${at}${e.location ? `, ${e.location}` : ""}`
}
