import { readFile, writeFile } from "node:fs/promises"
import type { JarvisEvent } from "../shared/types"

/**
 * Alarmes et rappels, tenus par JARVIS lui-même.
 *
 * Volontairement local : aucune dépendance à iCloud ni au modèle, donc une
 * alarme se pose en quelques millisecondes et survit au redémarrage. Les
 * déclenchements sont annoncés à voix haute et projetés à l'écran.
 */
export type Alarm = {
  id: string
  at: number
  label: string
  /** Répétition quotidienne : l'alarme se repose d'elle-même. */
  daily?: boolean
  /** Jours de la semaine (0 = dimanche). Exemple : 1 à 5 pour « en semaine ». */
  weekdays?: number[]
  /** Répétition à intervalle fixe, en millisecondes (toutes les 2 heures...). */
  everyMs?: number
}

/** Motif de répétition, indépendant de la première échéance. */
export type Repeat = { daily?: boolean; weekdays?: number[]; everyMs?: number }

const MINUTE = 60_000
const HOUR = 3_600_000

const DAYS = [
  ["dimanche"],
  ["lundi"],
  ["mardi"],
  ["mercredi"],
  ["jeudi"],
  ["vendredi"],
  ["samedi"]
]

/** Retire les mots d'habillage pour ne garder que le sujet de l'alarme. */
function cleanLabel(raw: string): string {
  // Le découpage laisse une espace en tête : on la retire d'abord, sinon
  // l'ancrage ^ ne voit jamais le mot de liaison.
  return raw
    .trim()
    .replace(/^(?:pour|de|d'|du|des|à|a|que|sur|le fait que)\s+/i, "")
    .replace(/\s*[.!?]+$/, "")
    .trim()
}

/** Prochaine occurrence d'une heure donnée, aujourd'hui ou demain. */
function nextAt(hour: number, minute: number, dayOffset: number | null, weekday: number | null): Date {
  const now = new Date()
  const target = new Date(now)
  target.setSeconds(0, 0)
  target.setHours(hour, minute)

  if (weekday !== null) {
    const delta = (weekday - target.getDay() + 7) % 7
    target.setDate(target.getDate() + (delta === 0 && target <= now ? 7 : delta))
    return target
  }

  if (dayOffset !== null) {
    target.setDate(target.getDate() + dayOffset)
    return target
  }

  if (target <= now) target.setDate(target.getDate() + 1)
  return target
}

/**
 * Comprend les formulations courantes en français.
 * Tout ce qui sort de ce cadre est laissé à Claude, qui posera l'alarme
 * par la passerelle.
 */
export function parseAlarm(text: string): ({ at: number; label: string } & Repeat) | null {
  const q = text.trim()
  // Pas de fin de mot imposée : « réveille-moi » prolonge « réveil ».
  if (!/\b(?:alarmes?|r[ée]veil|rappel|pr[ée]vien|minuteur|sonne)/i.test(q)) return null

  const daily = /\b(?:tous les jours|chaque jour|quotidien(?:ne)?|tous les matins)\b/i.test(q)

  // « toutes les 2 heures », « tous les 30 minutes », « toutes les heures »
  const interval = /\b(?:toutes?|chaque)\s+(?:les?\s+)?(?:(\d{1,3}|une?|un)\s*)?(minutes?|heures?|h)\b/i.exec(q)
  if (interval && !/\b(?:tous les jours|chaque jour)\b/i.test(interval[0])) {
    const rawCount = interval[1] ?? "1"
    const count = /^(?:un|une)$/i.test(rawCount) ? 1 : Number.parseInt(rawCount, 10)
    const unit = interval[2].toLowerCase()
    const everyMs = count * (unit.startsWith("h") ? HOUR : MINUTE)
    if (Number.isFinite(count) && count > 0 && everyMs >= MINUTE) {
      const label = cleanLabel(q.slice(interval.index + interval[0].length)) || "Rappel"
      return { at: Date.now() + everyMs, label, everyMs }
    }
  }

  // Jours de la semaine, seulement pour une répétition explicite.
  let weekdays: number[] | undefined
  if (/\ben\s+semaine\b/i.test(q)) {
    weekdays = [1, 2, 3, 4, 5]
  } else {
    const range = /\bdu\s+([a-zéû]+)\s+au\s+([a-zéû]+)\b/i.exec(q)
    const named = /\b(?:tous les|toutes les|chaque)\s+(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?\b/gi
    if (range) {
      const from = DAYS.findIndex(([name]) => name === range[1].toLowerCase())
      const to = DAYS.findIndex(([name]) => name === range[2].toLowerCase())
      if (from >= 0 && to >= 0) {
        weekdays = []
        for (let day = from; ; day = (day + 1) % 7) {
          weekdays.push(day)
          if (day === to || weekdays.length > 7) break
        }
      }
    } else {
      const found: number[] = []
      for (const match of q.matchAll(named)) {
        const day = DAYS.findIndex(([name]) => name === match[1].toLowerCase())
        if (day >= 0 && !found.includes(day)) found.push(day)
      }
      if (found.length) weekdays = found.sort((a, b) => a - b)
    }
  }

  // « dans 20 minutes », « dans 2 heures »
  const relative = /\bdans\s+(?:(une|un|\d{1,3})\s*)?(minute|minutes|min|heure|heures|h|seconde|secondes)\b/i.exec(q)
  if (relative) {
    const rawCount = relative[1] ?? "1"
    const count = /^(?:un|une)$/i.test(rawCount) ? 1 : Number.parseInt(rawCount, 10)
    const unit = relative[2].toLowerCase()
    const ms = unit.startsWith("h") ? HOUR : unit.startsWith("s") ? 1000 : MINUTE
    if (!Number.isFinite(count) || count <= 0) return null
    const label = cleanLabel(q.slice(relative.index + relative[0].length)) || "Rappel"
    return { at: Date.now() + count * ms, label, daily: false }
  }

  // « à 7h », « à 7h30 », « à 19 h 45 », « à 7:30 »
  const absolute = /\b(?:[àa]|vers)\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i.exec(q)
  if (!absolute) return null
  const hour = Number.parseInt(absolute[1], 10)
  const minute = absolute[2] ? Number.parseInt(absolute[2], 10) : 0
  if (hour > 23 || minute > 59) return null

  let dayOffset: number | null = null
  if (/\bapr[èe]s[-\s]demain\b/i.test(q)) dayOffset = 2
  else if (/\bdemain\b/i.test(q)) dayOffset = 1
  else if (/\baujourd'?hui\b/i.test(q)) dayOffset = 0

  let weekday: number | null = null
  if (dayOffset === null && !weekdays) {
    for (let index = 0; index < DAYS.length; index++) {
      if (new RegExp(`\\b${DAYS[index][0]}\\b`, "i").test(q)) {
        weekday = index
        break
      }
    }
  }

  // Le sujet suit « pour » / « de » ; sinon, ce qui reste après l'heure.
  const subject = /\b(?:pour|afin de|de)\s+(.{2,80})$/i.exec(q)
  const label = cleanLabel(subject ? subject[1] : q.slice(absolute.index + absolute[0].length)) || "Alarme"

  const at = weekdays
    ? firstWeekdayAt(hour, minute, weekdays).getTime()
    : nextAt(hour, minute, dayOffset, weekday).getTime()

  return { at, label, daily, ...(weekdays ? { weekdays } : {}) }
}

/** Prochaine occurrence d'une heure, sur l'un des jours demandés. */
function firstWeekdayAt(hour: number, minute: number, weekdays: number[]): Date {
  const now = new Date()
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(now)
    candidate.setDate(now.getDate() + offset)
    candidate.setHours(hour, minute, 0, 0)
    if (weekdays.includes(candidate.getDay()) && candidate > now) return candidate
  }
  const fallback = new Date(now)
  fallback.setHours(hour, minute, 0, 0)
  return fallback
}

/** Formate une échéance en langage parlé. */
export function spokenWhen(at: number): string {
  const date = new Date(at)
  const now = new Date()
  const hour = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")
  const sameDay = date.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)

  if (sameDay) return `aujourd'hui à ${hour}`
  if (date.toDateString() === tomorrow.toDateString()) return `demain à ${hour}`
  return `${date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} à ${hour}`
}

/** Décrit la répétition en une phrase courte, pour l'écran et la voix. */
export function repeatText(alarm: Alarm): string {
  if (alarm.everyMs) {
    const minutes = Math.round(alarm.everyMs / MINUTE)
    if (minutes % 60 === 0) {
      const hours = minutes / 60
      return `Rappel toutes les ${hours} heure${hours > 1 ? "s" : ""}.`
    }
    return `Rappel toutes les ${minutes} minutes.`
  }
  if (alarm.weekdays?.length) {
    const workweek = [1, 2, 3, 4, 5]
    if (alarm.weekdays.length === 5 && workweek.every((d) => alarm.weekdays!.includes(d))) return "Rappel en semaine."
    return `Rappel ${alarm.weekdays.map((d) => DAYS[d][0]).join(", ")}.`
  }
  if (alarm.daily) return "Rappel quotidien."
  return ""
}

export class Alarms {
  private items: Alarm[] = []
  private timers = new Map<string, NodeJS.Timeout>()

  constructor(
    private readonly storePath: string,
    private readonly emit: (event: JarvisEvent) => void
  ) {}

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.storePath, "utf8"))
      if (Array.isArray(parsed)) this.items = parsed.filter((a) => a?.id && a?.at && a?.label)
    } catch {
      this.items = []
    }
    // Les alarmes passées pendant l'arrêt sont abandonnées, sauf récurrentes.
    const now = Date.now()
    this.items = this.items.filter((a) => a.daily || a.weekdays?.length || a.everyMs || a.at > now)
    for (const alarm of this.items) this.arm(alarm)
    await this.save()
  }

  list(): Alarm[] {
    return [...this.items].sort((a, b) => a.at - b.at)
  }

  async add(at: number, label: string, repeat: Repeat | boolean = {}): Promise<Alarm> {
    const options: Repeat = typeof repeat === "boolean" ? { daily: repeat } : repeat
    const alarm: Alarm = { id: `al_${Date.now().toString(36)}`, at, label, ...options }
    this.items.push(alarm)
    this.arm(alarm)
    await this.save()
    return alarm
  }

  async cancel(id: string): Promise<boolean> {
    const index = this.items.findIndex((a) => a.id === id)
    if (index < 0) return false
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.items.splice(index, 1)
    await this.save()
    return true
  }

  async clear(): Promise<number> {
    const count = this.items.length
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.items = []
    await this.save()
    return count
  }

  stop() {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private arm(alarm: Alarm) {
    clearTimeout(this.timers.get(alarm.id))
    let delay = alarm.at - Date.now()

    // Échéance déjà passée (récurrente, ou PC resté éteint) : on vise la suivante.
    if (delay <= 0) {
      const next = this.following(alarm, alarm.at)
      if (next === null) return
      alarm.at = next
      delay = alarm.at - Date.now()
    }
    if (delay <= 0) return

    // setTimeout plafonne à ~24,8 jours : on fractionne les longues attentes.
    const MAX = 2_000_000_000
    if (delay > MAX) {
      this.timers.set(alarm.id, setTimeout(() => this.arm(alarm), MAX))
      return
    }

    this.timers.set(
      alarm.id,
      setTimeout(() => void this.fire(alarm), delay)
    )
  }

  private async fire(alarm: Alarm) {
    this.timers.delete(alarm.id)

    this.emit({ type: "alarm_alert", id: alarm.id, label: alarm.label, at: Date.now() })
    const repeat = repeatText(alarm)
    this.emit({
      type: "panel_show",
      panel: {
        title: "ALARME",
        subtitle: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
        blocks: [
          { type: "stats", items: [{ label: "échéance atteinte", value: alarm.label, accent: true }] },
          ...(repeat ? [{ type: "text" as const, text: repeat, dim: true }] : [])
        ]
      }
    })
    // La voix passe après la fanfare : l'interface enchaîne les deux.

    const next = this.following(alarm, alarm.at)
    if (next !== null) {
      alarm.at = next
      this.arm(alarm)
    } else {
      this.items = this.items.filter((a) => a.id !== alarm.id)
    }
    await this.save()
  }

  /** Prochaine échéance après `from`, selon le motif de répétition. Null si ponctuelle. */
  private following(alarm: Alarm, from: number): number | null {
    if (alarm.everyMs && alarm.everyMs >= MINUTE) {
      let next = from + alarm.everyMs
      const now = Date.now()
      if (next <= now) next += Math.ceil((now - next) / alarm.everyMs) * alarm.everyMs
      return next
    }

    if (alarm.weekdays?.length) {
      const base = new Date(from)
      for (let offset = 1; offset <= 14; offset++) {
        const candidate = new Date(base)
        candidate.setDate(base.getDate() + offset)
        if (alarm.weekdays.includes(candidate.getDay())) return candidate.getTime()
      }
      return null
    }

    if (alarm.daily) {
      const next = new Date(from)
      next.setDate(next.getDate() + 1)
      return next.getTime()
    }

    return null
  }

  private async save() {
    try {
      await writeFile(this.storePath, JSON.stringify(this.items, null, 2), "utf8")
    } catch {
      /* non bloquant */
    }
  }
}
