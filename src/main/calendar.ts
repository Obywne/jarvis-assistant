import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { googleAccess, googleToken } from "./google"
import { gmailReservations } from "./reservations"

/**
 * Agenda iCloud. Deux voies, selon ce que contient le fichier de configuration.
 *
 * 1. Un agenda publié depuis l'iPhone (« Agenda public » dans l'app
 *    Calendrier). Apple sert alors un fichier ICS en lecture seule à une URL
 *    secrète : aucun identifiant, aucune double authentification. C'est la
 *    voie la plus simple, et elle suffit pour consulter.
 *
 * 2. CalDAV, le protocole complet, qui exige un « mot de passe pour
 *    application » créé sur appleid.apple.com - l'identifiant Apple seul est
 *    refusé par la double authentification.
 *
 * Les deux voies peuvent cohabiter : les événements sont fusionnés.
 *
 * En CalDAV, les occurrences répétées sont développées par le serveur
 * (élément `expand` de la requête). Un agenda publié, lui, livre les règles
 * de récurrence brutes : il faut les déplier ici, d'où `occurrences()`.
 */
const BASE = "https://caldav.icloud.com"

export type CalEvent = {
  start: Date
  end: Date | null
  allDay: boolean
  title: string
  location?: string
  calendar: string
}

export type Credentials = { appleId: string; appPassword: string }

/** Emplacements acceptés pour les identifiants, par ordre de priorité. */
const CONFIG_PATHS = [
  join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "icloud.json"),
  join(homedir(), ".config", "jarvis", "icloud.json")
]

export const CONFIG_HINT = CONFIG_PATHS[0]

/** Premier fichier de configuration lisible, ou null. */
async function config(): Promise<Record<string, unknown> | null> {
  for (const path of CONFIG_PATHS) {
    try {
      // Le Bloc-notes enregistre en UTF-8 avec BOM : il ferait échouer JSON.parse.
      const parsed = JSON.parse((await readFile(path, "utf8")).replace(/^﻿/, ""))
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>
    } catch {
      /* fichier absent ou illisible */
    }
  }
  return null
}

export async function credentials(): Promise<Credentials | null> {
  const parsed = await config()
  if (!parsed) return null
  const appleId = String(parsed.appleId ?? "").trim()
  // Apple affiche le mot de passe avec des tirets ; il s'envoie sans.
  const appPassword = String(parsed.appPassword ?? "").replace(/[\s-]/g, "")
  return appleId && appPassword ? { appleId, appPassword } : null
}

/**
 * URL des agendas publiés. Acceptées sous `feed` (une seule) ou `feeds`
 * (plusieurs), avec ou sans le schéma `webcal://` que donne l'iPhone.
 */
export async function feeds(): Promise<string[]> {
  const parsed = await config()
  if (!parsed) return []
  const raw = [parsed.feed, ...(Array.isArray(parsed.feeds) ? parsed.feeds : [])]
  const urls: string[] = []
  for (const value of raw) {
    const url = String(value ?? "")
      .trim()
      .replace(/^webcal:/i, "https:")
    if (/^https?:\/\/\S+$/i.test(url) && !urls.includes(url)) urls.push(url)
  }
  return urls
}

function authHeader({ appleId, appPassword }: Credentials): string {
  return "Basic " + Buffer.from(`${appleId}:${appPassword}`).toString("base64")
}

async function dav(
  url: string,
  method: "PROPFIND" | "REPORT",
  body: string,
  creds: Credentials,
  depth = "0"
): Promise<string> {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: authHeader(creds),
      "content-type": "application/xml; charset=utf-8",
      depth
    },
    body,
    signal: AbortSignal.timeout(20_000)
  })

  if (res.status === 401) throw new Error("identifiants refusés par Apple")
  if (!res.ok && res.status !== 207) throw new Error(`CalDAV ${res.status}`)
  return res.text()
}

/** Première valeur d'une balise, quel que soit son préfixe de namespace. */
function tag(xml: string, name: string): string | null {
  const match = new RegExp(`<[^>]*\\b${name}[^>]*>([\\s\\S]*?)</[^>]*\\b${name}\\s*>`, "i").exec(xml)
  return match ? match[1].trim() : null
}

function hrefIn(xml: string): string | null {
  const inner = tag(xml, "href")
  return inner ? inner.replace(/<[^>]+>/g, "").trim() : null
}

const absolute = (href: string) => (href.startsWith("http") ? href : BASE + href)

/** Remonte jusqu'à la liste des agendas du compte. */
async function calendarHome(creds: Credentials): Promise<string> {
  const principalXml = await dav(
    `${BASE}/`,
    "PROPFIND",
    `<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`,
    creds
  )
  const principal = hrefIn(tag(principalXml, "current-user-principal") ?? "")
  if (!principal) throw new Error("compte Apple introuvable")

  const homeXml = await dav(
    absolute(principal),
    "PROPFIND",
    `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`,
    creds
  )
  const home = hrefIn(tag(homeXml, "calendar-home-set") ?? "")
  if (!home) throw new Error("dossier d'agendas introuvable")
  return absolute(home)
}

/** Agendas contenant des événements (on écarte les rappels et l'inbox). */
async function calendars(home: string, creds: Credentials): Promise<{ url: string; name: string }[]> {
  const xml = await dav(
    home,
    "PROPFIND",
    `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>`,
    creds,
    "1"
  )

  const blocks = xml.split(/<\/[^>]*\bresponse\s*>/i)
  const found: { url: string; name: string }[] = []
  for (const block of blocks) {
    if (!/\bcalendar\b/i.test(block)) continue
    if (!/VEVENT/i.test(block)) continue
    if (/\binbox\b|\boutbox\b|notification/i.test(block)) continue
    const href = hrefIn(block)
    if (!href) continue
    const name = (tag(block, "displayname") ?? "").replace(/<[^>]+>/g, "").trim()
    found.push({ url: absolute(href), name: name || "Agenda" })
  }
  return found
}

const stampUTC = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")

/* ------------------------------------------------------------------ */
/* Lecture ICS                                                         */
/* ------------------------------------------------------------------ */

const DAY_MS = 86_400_000
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

type ByDay = { weekday: number; nth: number | null }

type Recurrence = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"
  interval: number
  count: number | null
  until: Date | null
  byDay: ByDay[]
  byMonthDay: number[]
  byMonth: number[]
}

type RawEvent = {
  uid: string
  start: Date
  end: Date | null
  allDay: boolean
  title: string
  location?: string
  cancelled: boolean
  rrule: Recurrence | null
  exdates: number[]
  recurrenceId: Date | null
}

/** Déplie les lignes ICS (une continuation commence par une espace). */
function unfold(ics: string): string[] {
  return ics.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/)
}

function icsDate(value: string): { date: Date; allDay: boolean } | null {
  const clean = value.trim()
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(clean)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    return { date: new Date(Number(y), Number(m) - 1, Number(d)), allDay: true }
  }
  const full = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(clean)
  if (!full) return null
  const [, y, m, d, hh, mm, ss, z] = full
  const parts = [Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)] as const
  // Sans « Z », l'heure est locale (le fuseau TZID est ignoré faute de base de fuseaux).
  return { date: z ? new Date(Date.UTC(...parts)) : new Date(...parts), allDay: false }
}

const unescapeIcs = (value: string) =>
  value.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim()

function parseRRule(value: string): Recurrence | null {
  const parts = new Map<string, string>()
  for (const chunk of value.split(";")) {
    const sep = chunk.indexOf("=")
    if (sep > 0) parts.set(chunk.slice(0, sep).trim().toUpperCase(), chunk.slice(sep + 1).trim())
  }

  const freq = (parts.get("FREQ") ?? "").toUpperCase()
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null

  const numbers = (key: string) =>
    (parts.get(key) ?? "")
      .split(",")
      .map((n) => Number(n.trim()))
      .filter((n) => Number.isInteger(n) && n !== 0)

  const byDay: ByDay[] = []
  for (const raw of (parts.get("BYDAY") ?? "").split(",")) {
    const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(raw.trim())
    if (match) byDay.push({ weekday: WEEKDAYS.indexOf(match[2].toUpperCase()), nth: match[1] ? Number(match[1]) : null })
  }

  const until = parts.has("UNTIL") ? (icsDate(parts.get("UNTIL") ?? "")?.date ?? null) : null
  const count = parts.has("COUNT") ? Number(parts.get("COUNT")) : NaN
  const interval = Number(parts.get("INTERVAL") ?? 1)

  return {
    freq,
    interval: Number.isInteger(interval) && interval > 0 ? interval : 1,
    count: Number.isInteger(count) && count > 0 ? count : null,
    until,
    byDay,
    byMonthDay: numbers("BYMONTHDAY"),
    byMonth: numbers("BYMONTH")
  }
}

function parseRaw(ics: string): RawEvent[] {
  const events: RawEvent[] = []
  let current: (Partial<RawEvent> & { exdates: number[] }) | null = null
  // Les VEVENT imbriqués dans un VTIMEZONE n'existent pas, mais un VALARM
  // contient des champs homonymes : on l'ignore.
  let inAlarm = false

  for (const line of unfold(ics)) {
    if (/^BEGIN:VALARM/i.test(line)) inAlarm = true
    else if (/^END:VALARM/i.test(line)) inAlarm = false
    else if (/^BEGIN:VEVENT/i.test(line)) current = { exdates: [] }
    else if (/^END:VEVENT/i.test(line)) {
      if (current?.start) {
        events.push({
          uid: current.uid ?? `${current.start.getTime()}`,
          start: current.start,
          end: current.end ?? null,
          allDay: Boolean(current.allDay),
          title: current.title ?? "Sans titre",
          location: current.location,
          cancelled: Boolean(current.cancelled),
          rrule: current.rrule ?? null,
          exdates: current.exdates,
          recurrenceId: current.recurrenceId ?? null
        })
      }
      current = null
    } else if (current && !inAlarm) {
      const sep = line.indexOf(":")
      if (sep < 0) continue
      const key = line.slice(0, sep).toUpperCase()
      const value = line.slice(sep + 1)
      const name = key.split(";")[0]

      if (name === "DTSTART") {
        const parsed = icsDate(value)
        if (parsed) {
          current.start = parsed.date
          current.allDay = parsed.allDay || /VALUE=DATE(?!-)/i.test(key)
        }
      } else if (name === "DTEND") {
        const parsed = icsDate(value)
        if (parsed) current.end = parsed.date
      } else if (name === "DURATION") {
        const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value.trim())
        if (match && current.start) {
          const ms =
            (Number(match[1] ?? 0) * 86_400 + Number(match[2] ?? 0) * 3_600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0)) *
            1000
          if (ms > 0) current.end = new Date(current.start.getTime() + ms)
        }
      } else if (name === "SUMMARY") current.title = unescapeIcs(value)
      else if (name === "LOCATION") current.location = unescapeIcs(value)
      else if (name === "UID") current.uid = value.trim()
      else if (name === "STATUS") current.cancelled = /CANCELLED/i.test(value)
      else if (name === "RRULE") current.rrule = parseRRule(value)
      else if (name === "RECURRENCE-ID") current.recurrenceId = icsDate(value)?.date ?? null
      else if (name === "EXDATE") {
        for (const part of value.split(",")) {
          const parsed = icsDate(part)
          if (parsed) current.exdates.push(parsed.date.getTime())
        }
      }
    }
  }
  return events
}

/* ------------------------------------------------------------------ */
/* Récurrences                                                         */
/* ------------------------------------------------------------------ */

/** Jours du mois retenus par la règle, pour le mois d'`anchor`. */
function monthlyDays(anchor: Date, rule: Recurrence, base: Date): number[] {
  const year = anchor.getFullYear()
  const month = anchor.getMonth()
  if (rule.byMonth.length && !rule.byMonth.includes(month + 1)) return []

  const last = new Date(year, month + 1, 0).getDate()
  const firstWeekday = new Date(year, month, 1).getDay()
  const days: number[] = []

  if (rule.byDay.length) {
    for (const { weekday, nth } of rule.byDay) {
      const first = 1 + ((weekday - firstWeekday + 7) % 7)
      if (nth === null) {
        for (let day = first; day <= last; day += 7) days.push(day)
      } else if (nth > 0) {
        days.push(first + (nth - 1) * 7)
      } else {
        // « -1MO » : le dernier lundi du mois.
        const lastMatch = first + Math.floor((last - first) / 7) * 7
        days.push(lastMatch + (nth + 1) * 7)
      }
    }
  } else if (rule.byMonthDay.length) {
    // Un jour négatif compte depuis la fin du mois : -1 = le dernier jour.
    for (const day of rule.byMonthDay) days.push(day > 0 ? day : last + day + 1)
  } else {
    days.push(base.getDate())
  }

  return [...new Set(days.filter((day) => day >= 1 && day <= last))].sort((a, b) => a - b)
}

/**
 * Dates de début des occurrences qui touchent la fenêtre demandée.
 * Les séries anciennes sont rattrapées par un saut de périodes plutôt que
 * par une itération jour après jour depuis l'origine.
 */
function occurrences(raw: RawEvent, from: Date, to: Date): Date[] {
  const rule = raw.rrule
  if (!rule) return [raw.start]

  const base = raw.start
  const ceiling = rule.until && rule.until.getTime() < to.getTime() ? rule.until : to
  // Marge d'un jour : un événement commencé la veille peut empiéter.
  const floor = from.getTime() - DAY_MS
  const kept: Date[] = []
  const MAX_STEPS = 2000
  let seen = 0

  /** Retourne false quand la série est épuisée. */
  const consider = (date: Date): boolean => {
    if (rule.count !== null && seen >= rule.count) return false
    if (date.getTime() > ceiling.getTime()) return false
    seen += 1
    if (date.getTime() >= floor) kept.push(date)
    return true
  }

  const at = (year: number, month: number, day: number) =>
    new Date(year, month, day, base.getHours(), base.getMinutes(), base.getSeconds(), 0)

  // Sans COUNT, on peut sauter directement près de la fenêtre.
  const skip = (periods: number) => (rule.count === null && periods > 0 ? periods : 0)

  if (rule.freq === "DAILY") {
    const start = skip(Math.floor((from.getTime() - base.getTime()) / (DAY_MS * rule.interval)))
    for (let step = 0; step < MAX_STEPS; step++) {
      if (!consider(at(base.getFullYear(), base.getMonth(), base.getDate() + (start + step) * rule.interval))) break
    }
  } else if (rule.freq === "WEEKLY") {
    const weekdays = (rule.byDay.length ? rule.byDay.map((d) => d.weekday) : [base.getDay()]).sort((a, b) => a - b)
    const week = new Date(base.getFullYear(), base.getMonth(), base.getDate() - base.getDay())
    const start = skip(Math.floor((from.getTime() - week.getTime()) / (DAY_MS * 7 * rule.interval)))
    weeks: for (let step = 0; step < MAX_STEPS; step++) {
      const offset = (start + step) * 7 * rule.interval
      for (const weekday of weekdays) {
        const date = at(week.getFullYear(), week.getMonth(), week.getDate() + offset + weekday)
        if (date.getTime() < base.getTime()) continue
        if (!consider(date)) break weeks
      }
    }
  } else if (rule.freq === "MONTHLY") {
    const months = (from.getFullYear() - base.getFullYear()) * 12 + (from.getMonth() - base.getMonth())
    const start = skip(Math.floor(months / rule.interval))
    cycles: for (let step = 0; step < MAX_STEPS; step++) {
      const anchor = new Date(base.getFullYear(), base.getMonth() + (start + step) * rule.interval, 1)
      if (anchor.getTime() > ceiling.getTime()) break
      for (const day of monthlyDays(anchor, rule, base)) {
        const date = at(anchor.getFullYear(), anchor.getMonth(), day)
        if (date.getTime() < base.getTime()) continue
        if (!consider(date)) break cycles
      }
    }
  } else {
    const start = skip(Math.floor((from.getFullYear() - base.getFullYear()) / rule.interval))
    for (let step = 0; step < MAX_STEPS; step++) {
      if (!consider(at(base.getFullYear() + (start + step) * rule.interval, base.getMonth(), base.getDate()))) break
    }
  }

  return kept
}

/**
 * Déplie une liste d'événements bruts en occurrences datées.
 * Un VEVENT portant RECURRENCE-ID remplace l'occurrence correspondante
 * de sa série : déplacée si l'événement subsiste, supprimée s'il est annulé.
 */
function expand(raws: RawEvent[], from: Date, to: Date, calendar: string): CalEvent[] {
  const overridden = new Set<string>()
  for (const raw of raws) {
    if (raw.recurrenceId) overridden.add(`${raw.uid}|${raw.recurrenceId.getTime()}`)
  }

  const out: CalEvent[] = []
  for (const raw of raws) {
    if (raw.cancelled) continue
    const span = raw.end ? raw.end.getTime() - raw.start.getTime() : 0

    if (raw.recurrenceId) {
      out.push({
        start: raw.start,
        end: raw.end,
        allDay: raw.allDay,
        title: raw.title,
        location: raw.location,
        calendar
      })
      continue
    }

    for (const start of occurrences(raw, from, to)) {
      if (raw.exdates.includes(start.getTime())) continue
      if (overridden.has(`${raw.uid}|${start.getTime()}`)) continue
      out.push({
        start,
        end: span > 0 ? new Date(start.getTime() + span) : null,
        allDay: raw.allDay,
        title: raw.title,
        location: raw.location,
        calendar
      })
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

/** Nom d'agenda tiré du ICS (X-WR-CALNAME), sinon un libellé neutre. */
function feedName(ics: string): string {
  const match = /^X-WR-CALNAME(?:;[^:]*)?:(.*)$/im.exec(ics)
  const name = match ? unescapeIcs(match[1]) : ""
  return name || "iPhone"
}

async function fromFeed(url: string, from: Date, to: Date): Promise<CalEvent[]> {
  const res = await fetch(url, {
    headers: { accept: "text/calendar, text/plain, */*" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`agenda publié ${res.status}`)

  const ics = await res.text()
  if (!/BEGIN:VCALENDAR/i.test(ics)) throw new Error("ce lien ne renvoie pas un agenda")
  return expand(parseRaw(ics), from, to, feedName(ics))
}

async function fromCalDAV(creds: Credentials, from: Date, to: Date): Promise<CalEvent[]> {
  const home = await calendarHome(creds)
  const list = await calendars(home, creds)
  if (!list.length) return []

  const range = `<c:time-range start="${stampUTC(from)}" end="${stampUTC(to)}"/>`
  const body =
    `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
    `<d:prop><c:calendar-data><c:expand start="${stampUTC(from)}" end="${stampUTC(to)}"/></c:calendar-data></d:prop>` +
    `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${range}</c:comp-filter></c:comp-filter></c:filter>` +
    `</c:calendar-query>`

  const results = await Promise.all(
    list.map(async (cal) => {
      try {
        const xml = await dav(cal.url, "REPORT", body, creds, "1")
        // Le serveur a normalement déjà déplié les récurrences ; `expand` ne
        // fait alors rien, mais couvre le cas où il aurait ignoré la demande.
        return expand(parseRaw(xml), from, to, cal.name)
      } catch {
        return []
      }
    })
  )
  return results.flat()
}

/* ------------------------------------------------------------------ */
/* Google Agenda                                                       */
/* ------------------------------------------------------------------ */

async function fromGoogle(from: Date, to: Date): Promise<CalEvent[]> {
  const headers = { authorization: `Bearer ${await googleAccess()}` }

  const listRes = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader", {
    headers,
    signal: AbortSignal.timeout(20_000)
  })
  if (!listRes.ok) throw new Error(`Google Agenda ${listRes.status}`)
  const list = ((await listRes.json()) as { items?: { id: string; summary?: string; summaryOverride?: string }[] }).items ?? []

  // On écarte les calendriers décoratifs (numéros de semaine, jours fériés).
  const wanted = list.filter((cal) => !/#weeknum@|#holiday@/i.test(cal.id))

  const results = await Promise.all(
    wanted.map(async (cal) => {
      try {
        const url =
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events` +
          `?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(from.toISOString())}` +
          `&timeMax=${encodeURIComponent(to.toISOString())}`
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
        if (!res.ok) return []
        const items =
          ((await res.json()) as {
            items?: {
              status?: string
              summary?: string
              location?: string
              start?: { date?: string; dateTime?: string }
              end?: { date?: string; dateTime?: string }
            }[]
          }).items ?? []
        const name = cal.summaryOverride || cal.summary || "Google"
        const out: CalEvent[] = []
        for (const item of items) {
          if (item.status === "cancelled" || !item.start) continue
          const allDay = Boolean(item.start.date && !item.start.dateTime)
          const parse = (v?: { date?: string; dateTime?: string }) => {
            if (!v) return null
            if (v.dateTime) return new Date(v.dateTime)
            if (v.date) {
              const [y, m, d] = v.date.split("-").map(Number)
              return new Date(y, m - 1, d)
            }
            return null
          }
          const start = parse(item.start)
          if (!start) continue
          out.push({
            start,
            end: parse(item.end),
            allDay,
            title: item.summary?.trim() || "Sans titre",
            location: item.location,
            calendar: name
          })
        }
        return out
      } catch {
        return []
      }
    })
  )
  return results.flat()
}

/** Événements entre deux dates, toutes sources confondues, triés chronologiquement. */
export async function events(from: Date, to: Date): Promise<CalEvent[]> {
  const [creds, published, google] = await Promise.all([credentials(), feeds(), googleToken()])
  if (!creds && !published.length && !google) throw new Error("agenda non connecté")

  const sources: Promise<CalEvent[]>[] = published.map((url) => fromFeed(url, from, to))
  if (creds) sources.push(fromCalDAV(creds, from, to))
  if (google) {
    sources.push(fromGoogle(from, to))
    sources.push(gmailReservations(from, to))
  }

  const settled = await Promise.allSettled(sources)
  const collected = settled.filter((r) => r.status === "fulfilled").flatMap((r) => r.value)

  // Toutes les sources en échec : on remonte la première cause plutôt que
  // de faire croire à un agenda vide.
  if (!collected.length) {
    const failure = settled.find((r) => r.status === "rejected")
    if (failure && failure.status === "rejected") {
      throw failure.reason instanceof Error ? failure.reason : new Error(String(failure.reason))
    }
  }

  const seen = new Set<string>()
  return collected
    .filter((event) => event.start < to && (event.end ?? event.start) >= from)
    .filter((event) => {
      // Un agenda publié et CalDAV peuvent livrer le même rendez-vous.
      const key = `${event.start.getTime()}|${event.title}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}
