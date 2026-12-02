import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { PanelData } from "../shared/panel"

/**
 * Liste de choses à faire de monsieur, tenue par JARVIS lui-même.
 *
 * « Demain appeler monsieur X », « ajoute à ma liste : aller en courses
 * samedi » : la tâche est notée en quelques millisecondes, sans le cerveau,
 * avec le jour qu'il a dit. Elle se consulte (« qu'est-ce que j'ai à faire
 * demain ? »), se coche (« c'est fait pour les courses ») et se rappelle
 * d'elle-même, sans voix : une notification le matin du jour dit, ou à
 * l'heure dite si la tâche en a une.
 *
 * Volontairement local, comme les alarmes : un fichier, aucune dépendance à
 * un service ni au modèle. Tout ce que les formules d'ici ne reconnaissent
 * pas part au cerveau, qui se sert des mêmes fonctions par la passerelle.
 */
export type Todo = {
  id: string
  text: string
  /** Jour prévu, en heure locale : « 2026-11-19 ». Absent : pas de jour. */
  due?: string
  /** Heure prévue ce jour-là : « 14:30 ». */
  time?: string
  created: number
  /** Instant où la tâche a été cochée. */
  done?: number
  /** Rappel déjà envoyé pour cette échéance (jour, ou jour et heure). */
  reminded?: string
}

type Store = { items: Todo[]; digest?: string; morning?: string | null }

const DIR = process.env.JARVIS_DATA || join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const FILE = join(DIR, "todo.json")
/** Heure du rappel du matin, quand rien d'autre n'est réglé (todo.json : "morning": "08:30", ou null pour aucun). */
const MORNING = "09:00"
/** Une tâche cochée reste visible ce temps-là (pour la décocher), puis quitte la liste. */
const KEEP_DONE_MS = 2 * 24 * 3_600_000

// ---------------------------------------------------------------- dates

const pad = (n: number) => String(n).padStart(2, "0")

/** Jour local d'une date : « 2026-11-19 ». */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
  return next
}

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"]
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"]
const COUNTS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15 }

/** Sans accents ni majuscules, apostrophes droites : les formules se comparent sur cette forme. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’`]/g, "'")
    .toLowerCase()
}

export type When = { due?: string; time?: string; rest: string }

/**
 * Le jour et l'heure dits dans une phrase, et la phrase sans eux. Les
 * positions se cherchent sur la forme sans accents, qui a la même longueur
 * que l'originale : ce qui reste garde ses accents et ses majuscules.
 */
export function parseWhen(text: string, now: Date = new Date()): When {
  let rest = text
  let due: Date | null = null
  let time: string | undefined

  const take = (pattern: RegExp): RegExpExecArray | null => {
    const hit = pattern.exec(plain(rest))
    if (!hit) return null
    rest = (rest.slice(0, hit.index) + " " + rest.slice(hit.index + hit[0].length)).replace(/\s+/g, " ").trim()
    return hit
  }
  const part = "(?:\\s+(?:matin|midi|soir|apres[- ]midi|aprem|dans la (?:matinee|journee|soiree)))?"

  // Le jour. Les formules les plus longues d'abord (« après-demain » avant « demain »).
  let hit: RegExpExecArray | null
  if ((hit = take(new RegExp(`\\b(?:pour\\s+|d')?apres[- ]demain${part}\\b`)))) due = addDays(now, 2)
  else if ((hit = take(new RegExp(`\\b(?:pour\\s+|des\\s+)?demain${part}\\b`)))) due = addDays(now, 1)
  else if ((hit = take(/\b(?:pour\s+)?(?:aujourd'?hui|ce matin|ce midi|cet apres[- ]midi|cet aprem|ce soir|cette nuit|tout a l'heure|dans la journee)\b/))) due = addDays(now, 0)
  else if ((hit = take(/\bdans\s+(\d{1,2}|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|quinze)\s+(jours?|semaines?)\b/))) {
    const count = COUNTS[hit[1]] ?? Number.parseInt(hit[1], 10)
    due = addDays(now, count * (hit[2].startsWith("semaine") ? 7 : 1))
  } else if ((hit = take(/\b(?:pour\s+)?la semaine prochaine\b/))) {
    // Le lundi qui vient.
    due = addDays(now, ((8 - now.getDay()) % 7) || 7)
  } else if ((hit = take(/\b(?:pour\s+)?ce week[- ]?end\b/))) {
    // Samedi ; déjà en week-end, c'est aujourd'hui.
    due = addDays(now, now.getDay() === 6 || now.getDay() === 0 ? 0 : 6 - now.getDay())
  } else if ((hit = take(new RegExp(`\\b(?:pour\\s+)?(?:ce\\s+|le\\s+)?(${WEEKDAYS.join("|")})(?:\\s+prochain)?${part}\\b`)))) {
    // Le prochain jour de ce nom ; dit le jour même, c'est celui de la semaine suivante.
    const delta = (WEEKDAYS.indexOf(hit[1]) - now.getDay() + 7) % 7
    due = addDays(now, delta === 0 ? 7 : delta)
  } else if ((hit = take(new RegExp(`\\b(?:pour\\s+)?le\\s+(\\d{1,2}|premier|1er)(?:\\s+(${MONTHS.join("|")}))?(?:\\s+(\\d{4}))?\\b(?!\\s*(?:h|heures?|:)\\b)`)))) {
    const day = /^\d/.test(hit[1]) ? Number.parseInt(hit[1], 10) : 1
    if (day >= 1 && day <= 31) {
      let month = hit[2] ? MONTHS.indexOf(hit[2]) : now.getMonth()
      let year = hit[3] ? Number.parseInt(hit[3], 10) : now.getFullYear()
      let candidate = new Date(year, month, day)
      // Un jour déjà passé désigne le mois suivant (ou l'an prochain, si le mois est dit).
      if (!hit[3] && candidate < addDays(now, 0)) {
        if (hit[2]) year++
        else month++
        candidate = new Date(year, month, day)
      }
      due = candidate
    }
  }

  // L'heure : « à 14h », « à 14h30 », « vers 18 heures », « à midi ».
  const clock = take(/\b(?:a|vers|pour)\s+(\d{1,2})\s*(?:h|heures?|:)\s*(\d{2})?\b/)
  if (clock) {
    const hour = Number.parseInt(clock[1], 10)
    const minute = clock[2] ? Number.parseInt(clock[2], 10) : 0
    if (hour <= 23 && minute <= 59) time = `${pad(hour)}:${pad(minute)}`
  } else if (take(/\b(?:a|vers|pour)\s+midi\b/)) time = "12:00"
  if (time && !due) {
    // Une heure sans jour : aujourd'hui, ou demain si elle est déjà passée.
    const [h, m] = time.split(":").map(Number)
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m)
    due = at > now ? addDays(now, 0) : addDays(now, 1)
  }
  return { ...(due ? { due: dayKey(due) } : {}), ...(time ? { time } : {}), rest }
}

/** Le jour d'une tâche, dit comme on parle : « aujourd'hui », « demain », « samedi », « le 3 décembre ». */
export function spokenDay(due: string, now: Date = new Date()): string {
  const [y, m, d] = due.split("-").map(Number)
  const date = new Date(y, m - 1, d)
  const delta = Math.round((date.getTime() - addDays(now, 0).getTime()) / 86_400_000)
  if (delta === 0) return "aujourd'hui"
  if (delta === 1) return "demain"
  if (delta === 2) return "après-demain"
  if (delta === -1) return "hier"
  if (delta > 2 && delta < 7) return date.toLocaleDateString("fr-FR", { weekday: "long" })
  return "le " + date.toLocaleDateString("fr-FR", { weekday: delta > 0 && delta < 14 ? "long" : undefined, day: "numeric", month: "long" })
}

const spokenTime = (time: string) => time.replace(/^0/, "").replace(":00", " heures").replace(":", " heures ")

// ---------------------------------------------------------------- ce que monsieur dit

/** Mise au propre de l'intitulé : sans mot de liaison en tête, sans ponctuation finale, majuscule au début. */
function label(raw: string): string {
  let t = raw.replace(/\s+/g, " ").trim()
  let before = ""
  while (before !== t) {
    before = t
    t = t
      .replace(/^[\s:,;.\-–]+/, "")
      .replace(/^(?:que\s+)?(?:je\s+dois|j'ai\s+a|il\s+faut\s+que\s+je|il\s+faut\s+que\s+j'|il\s+faut|je\s+veux|je\s+voudrais|penser?\s+[àa]|pense\s+[àa])\s+/i, "")
      .replace(/^(?:de\s+|d')(?=\S)/i, "")
      .replace(/[\s:,;.!?\-–]+$/, "")
  }
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : ""
}

/** La phrase sans le mot d'appel ni les politesses (« Jarvis, ... s'il te plaît ») : les formules s'ancrent sur son début et sa fin. */
function polite(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:dis[\s,]+)?jarvis[\s,.:!]+/i, "")
    .replace(/[\s,]+(?:s['’]il\s+te\s+pla[iî]t|stp|merci)[\s.!]*$/i, "")
    .trim()
}

/** Verbe à l'infinitif en tête (« appeler », « aller », « prendre », « voir ») : la forme d'une chose à faire. */
const INFINITIVE = /^(?:(?:me|m'|se|s'|te|t'|lui|leur|y|en|ne\s+pas)\s*)?[a-zà-ÿ'-]{2,}(?:er|ir|re|oir)\b/i

/** Verbes à l'impératif qui se terminent comme un infinitif : ce sont des ordres pour tout de suite, pas des choses à faire. */
const ORDER_NOT_TASK = /^(?:ouvre|montre|mets|met|dis|lis|fais|ecris|envoie|appelle|lance|joue|cherche|trouve|affiche|active|coupe|eteins|allume|regle|programme)\b/

const LIST = "(?:liste(?:\\s+(?:de\\s+(?:choses|trucs)\\s+a\\s+faire|des?\\s+taches|de\\s+taches))?|to[- ]?do(?:[- ]?list)?|taches|choses\\s+a\\s+faire|pense[- ]bete)"

export type Added = { text: string; due?: string; time?: string }

/**
 * Chose à faire dictée : renvoie son intitulé et son jour, ou null si la
 * phrase n'en est pas une (elle part alors au cerveau). Les formules :
 * « ajoute à ma liste : ... », « ajoute ... à ma liste », « à faire demain :
 * ... », « note que je dois ... », « fais-moi penser à ... », « rappelle-moi
 * de ... demain » (sans heure : avec une heure, c'est une alarme), et la
 * forme nue « demain appeler monsieur X ».
 */
export function parseTodoAdd(text: string, now: Date = new Date()): Added | null {
  const q = polite(text)
  const p = plain(q)
  if (!q || q.length > 240) return null
  // Une question, ou une autre liste (les courses) : ce n'est pas une chose à faire dictée.
  if (/\?\s*$/.test(q) || /^(?:qu'|que |quoi|quel|quelle|est[- ]ce|combien|ou |quand )/.test(p)) return null
  if (/\bliste\s+(?:de|des)\s+courses\b/.test(p)) return null

  let body: string | null = null
  let m: RegExpExecArray | null
  const verb = "(?:ajoute|ajouter|rajoute|rajouter|mets|met|note|noter|inscris|marque|ecris)"
  if ((m = new RegExp(`^${verb}(?:[- ]moi)?\\s+(?:a|dans|sur|en)\\s+(?:ma|la|mes|les)\\s+${LIST}\\s*[:,]?\\s*(?:de\\s+|d'|que\\s+)?(.+)$`).exec(p))) {
    body = q.slice(q.length - m[1].length)
  } else if ((m = new RegExp(`^${verb}(?:[- ]moi)?\\s+(.+?)\\s+(?:a|dans|sur|en)\\s+(?:ma|la|mes|les)\\s+${LIST}((?:\\s+.*)?)$`).exec(p))) {
    const start = p.indexOf(m[1])
    body = q.slice(start, start + m[1].length) + " " + q.slice(q.length - m[2].length)
  } else if ((m = /^(?:a\s+faire|chose\s+a\s+faire|tache|todo|to[- ]do|pense[- ]bete)\b\s*(.*)$/.exec(p))) {
    body = q.slice(q.length - m[1].length)
  } else if ((m = /^(?:note|notes|retiens|n'oublie\s+pas)\s+(?:bien\s+)?(?:que\s+)?(?:je\s+dois|j'ai\s+a|il\s+faut\s+que\s+j[e']|il\s+faut)\s*(.+)$/.exec(p))) {
    body = q.slice(q.length - m[1].length)
  } else if ((m = /^(?:fais[- ]moi\s+penser|pense\s+a\s+me\s+(?:rappeler|faire\s+penser)|il\s+faut\s+que\s+je\s+pense)\s+(?:a\s+|d'|de\s+)?(.+)$/.exec(p))) {
    body = q.slice(q.length - m[1].length)
  } else if ((m = /^rappelle[- ]moi\s+(.+)$/.exec(p))) {
    // « rappelle-moi dans vingt minutes... », « ... à 14h » : c'est une alarme, elle sonne. Sans heure, c'est une chose à faire.
    if (/\bdans\s+(?:\S+\s+){0,2}?(?:minutes?|min|heures?|h|secondes?)\b/.test(p) || /\b(?:a|vers)\s+\d{1,2}\s*(?:h|heures?|:)/.test(p) || /\b(?:tous les|toutes les|chaque)\b/.test(p)) return null
    body = q.slice(q.length - m[1].length)
  }

  if (body === null) {
    // Forme nue : un jour et un verbe à l'infinitif (« demain appeler monsieur X », « aller en courses samedi »).
    const when = parseWhen(q, now)
    if (!when.due) return null
    const rest = when.rest.replace(/^[\s:,;]+/, "")
    if (!INFINITIVE.test(rest) || ORDER_NOT_TASK.test(plain(rest))) return null
    const bare = label(rest)
    return bare.length >= 3 ? { text: bare, due: when.due, ...(when.time ? { time: when.time } : {}) } : null
  }
  const when = parseWhen(body, now)
  const task = label(when.rest)
  if (task.length < 2) return null
  return { text: task, ...(when.due ? { due: when.due } : {}), ...(when.time ? { time: when.time } : {}) }
}

/**
 * Tâche écrite dans la liste elle-même (appli du téléphone, passerelle) : tout
 * le texte est la tâche, le jour et l'heure qu'il contient sont retirés de
 * l'intitulé. « Demain appeler monsieur X », « acheter du pain », « courses
 * samedi à 10h ».
 */
export function todoFromTyped(text: string, now: Date = new Date()): Added | null {
  const q = text.replace(/\s+/g, " ").trim().slice(0, 240)
  if (!q) return null
  const said = parseTodoAdd(q, now)
  if (said) return said
  const when = parseWhen(q, now)
  const task = label(when.rest) || label(q)
  if (!task) return null
  return { text: task, ...(when.due ? { due: when.due } : {}), ...(when.time ? { time: when.time } : {}) }
}

export type Query = { scope: "today" | "tomorrow" | "week" | "all" }

/** « Qu'est-ce que j'ai à faire demain ? », « lis ma liste », « mes tâches » : la période demandée, ou null. */
export function parseTodoQuery(text: string): Query | null {
  const p = plain(polite(text)).replace(/[?!.]+\s*$/, "").trim()
  const asks =
    /\b(?:qu'est[- ]ce\s+que?\s*j'ai|qu'ai[- ]je|j'ai\s+quoi|quoi)\s+(?:a\s+faire|de\s+prevu\s+a\s+faire|sur\s+ma\s+liste)\b/.test(p) ||
    /\bqu'est[- ]ce\s+qu'il\s+(?:me\s+)?reste\s+a\s+faire\b/.test(p) ||
    new RegExp(`^(?:lis|dis|donne|montre|affiche|rappelle)(?:[- ]moi)?\\s+(?:ma|la|mes|les)\\s+${LIST}\\b`).test(p) ||
    new RegExp(`^(?:ma|mes)\\s+${LIST}(?:\\s+(?:pour|d')?\\s*(?:aujourd'?hui|demain|de la semaine|cette semaine))?$`).test(p) ||
    new RegExp(`\\b(?:qu'y a[- ]t[- ]il|qu'est[- ]ce\\s+qu'il\\s+y\\s+a|il\\s+y\\s+a\\s+quoi)\\s+(?:sur|dans)\\s+ma\\s+${LIST}\\b`).test(p)
  if (!asks) return null
  if (/\bdemain\b/.test(p)) return { scope: "tomorrow" }
  if (/\b(?:cette semaine|de la semaine|la semaine)\b/.test(p)) return { scope: "week" }
  if (/\b(?:aujourd'?hui|ce soir|ce matin|maintenant|reste)\b/.test(p)) return { scope: "today" }
  return { scope: "all" }
}

export type Change = { kind: "done" | "remove"; ref: string }

/** « C'est fait pour les courses », « coche appeler monsieur X », « supprime les courses de ma liste » : la tâche visée, ou null. */
export function parseTodoChange(text: string): Change | null {
  const q = polite(text).replace(/[.!]+$/, "")
  const p = plain(q)
  let m: RegExpExecArray | null
  const tail =(captured: string) => q.slice(q.length - captured.length).trim()
  if ((m = new RegExp(`^(?:supprime|enleve|retire|efface|annule)\\s+(.+?)\\s+(?:de|dans|sur)\\s+(?:ma|la|mes)\\s+${LIST}$`).exec(p))) {
    const start = p.indexOf(m[1])
    return { kind: "remove", ref: q.slice(start, start + m[1].length) }
  }
  if ((m = /^(?:c'est\s+(?:fait|bon|regle|termine)|c'est\s+ok|j'ai\s+(?:fini|termine|fait))\s+(?:pour\s+|avec\s+|de\s+|d')?(.+)$/.exec(p))) return { kind: "done", ref: tail(m[1]) }
  if ((m = new RegExp(`^(?:coche|cocher|raye|rayer|barre|valide|termine)\\s+(.+?)(?:\\s+(?:de|dans|sur)\\s+(?:ma|la|mes)\\s+${LIST})?$`).exec(p))) {
    const start = p.indexOf(m[1])
    return { kind: "done", ref: q.slice(start, start + m[1].length) }
  }
  if ((m = /^(?:marque|note|mets)\s+(.+?)\s+comme\s+(?:fait|faite|termine|terminee|regle|reglee)$/.exec(p))) {
    const start = p.indexOf(m[1])
    return { kind: "done", ref: q.slice(start, start + m[1].length) }
  }
  if ((m = /^(.+?)[, ]+c'est\s+(?:fait|bon|regle|termine)$/.exec(p))) return { kind: "done", ref: q.slice(0, m[1].length) }
  return null
}

const SMALL = new Set(["le", "la", "les", "l", "un", "une", "des", "de", "du", "d", "a", "au", "aux", "en", "et", "pour", "mon", "ma", "mes", "chez", "avec", "sur", "dans", "que", "qui"])
const words = (text: string) => plain(text).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !SMALL.has(w))

/**
 * La tâche que désigne ce que monsieur a dit (« les courses », « monsieur
 * X », ou son numéro dans la liste). Null si aucune ne ressemble, ou si deux
 * ressemblent autant : JARVIS demande alors laquelle.
 */
export function matchTodo(ref: string, items: Todo[]): Todo | null {
  // Dans l'ordre où la liste se lit et s'affiche : le numéro dit est celui qu'on voit.
  const open = flat(arrange(items))
  const index = /^\s*(?:la\s+|le\s+|numero\s+|n°\s*)?(\d{1,2})\s*$/.exec(plain(ref))
  if (index) return open[Number.parseInt(index[1], 10) - 1] ?? null
  const wanted = words(ref)
  if (!wanted.length) return null
  const scored = open
    .map((t) => {
      const have = words(t.text)
      const hits = wanted.filter((w) => have.some((h) => h === w || (w.length >= 4 && (h.startsWith(w) || w.startsWith(h))))).length
      return { t, score: hits / wanted.length, hits }
    })
    .filter((s) => s.hits > 0 && s.score >= 0.5)
    .sort((a, b) => b.score - a.score || b.hits - a.hits)
  if (!scored.length) return null
  if (scored.length > 1 && scored[1].score === scored[0].score && scored[1].hits === scored[0].hits) return null
  return scored[0].t
}

// ---------------------------------------------------------------- liste

/** Rang d'une tâche dans la liste : par jour (sans jour à la fin) ; dans un même jour, celles sans heure, puis par heure. */
function order(a: Todo, b: Todo): number {
  const key = (t: Todo) => (t.due ?? "9999-12-31") + " " + (t.time ?? "")
  return key(a).localeCompare(key(b)) || a.created - b.created
}

export type Listing = { late: Todo[]; today: Todo[]; tomorrow: Todo[]; later: Todo[]; someday: Todo[]; done: Todo[] }

/** La liste rangée par échéance (les tâches cochées récemment à part). */
export function arrange(items: Todo[], now: Date = new Date()): Listing {
  const today = dayKey(now)
  const tomorrow = dayKey(addDays(now, 1))
  const open = items.filter((t) => !t.done).sort(order)
  return {
    late: open.filter((t) => t.due && t.due < today),
    today: open.filter((t) => t.due === today),
    tomorrow: open.filter((t) => t.due === tomorrow),
    later: open.filter((t) => t.due && t.due > tomorrow),
    someday: open.filter((t) => !t.due),
    done: items.filter((t) => t.done).sort((a, b) => (b.done ?? 0) - (a.done ?? 0))
  }
}

/** Les tâches à faire, dans l'ordre de la liste. */
function flat(l: Listing): Todo[] {
  return [...l.late, ...l.today, ...l.tomorrow, ...l.later, ...l.someday]
}

/** La liste en texte numéroté, pour le cerveau (passerelle) : « 2. [demain, 14 h 00] Appeler le plombier ». */
export function todoText(items: Todo[], now: Date = new Date()): string {
  const l = arrange(items, now)
  const open = flat(l)
  if (!open.length) return "Liste vide."
  const today = dayKey(now)
  return open
    .map((t, i) => {
      const when = !t.due ? "sans date" : t.due < today ? `en retard, prévu ${spokenDay(t.due, now)}` : spokenDay(t.due, now)
      return `${i + 1}. [${when}${t.time ? `, ${shortClock(t.time)}` : ""}] ${t.text}`
    })
    .join("\n")
}

const names = (list: Todo[]) => list.map((t) => t.text.charAt(0).toLowerCase() + t.text.slice(1) + (t.time ? ` à ${spokenTime(t.time)}` : ""))
const enumerate = (parts: string[]) => (parts.length <= 1 ? parts.join("") : parts.slice(0, -1).join(", ") + " et " + parts[parts.length - 1])

/** La liste dite à voix haute, pour la période demandée. Courte : au-delà de six tâches, le compte suffit. */
export function spokenList(items: Todo[], scope: Query["scope"], now: Date = new Date()): string {
  const l = arrange(items, now)
  const some = (list: Todo[]) => (list.length > 6 ? `${enumerate(names(list.slice(0, 5)))}, et ${list.length - 5} autres` : enumerate(names(list)))
  const parts: string[] = []
  if (scope === "tomorrow") {
    return l.tomorrow.length ? `Demain, monsieur : ${some(l.tomorrow)}.` : "Rien de noté pour demain, monsieur."
  }
  if (l.late.length) parts.push(`En retard : ${some(l.late)}.`)
  if (l.today.length) parts.push(`Aujourd'hui : ${some(l.today)}.`)
  if (scope === "today") {
    return parts.length ? parts.join(" ") : "Rien à faire aujourd'hui, monsieur."
  }
  if (l.tomorrow.length) parts.push(`Demain : ${some(l.tomorrow)}.`)
  const week = dayKey(addDays(now, 7))
  const later = scope === "week" ? l.later.filter((t) => (t.due ?? "") <= week) : l.later
  if (later.length) {
    parts.push(`Ensuite : ${enumerate(later.slice(0, 6).map((t) => `${names([t])[0]} ${spokenDay(t.due!, now)}`))}${later.length > 6 ? `, et ${later.length - 6} autres` : ""}.`)
  }
  if (scope === "all" && l.someday.length) parts.push(`Sans date : ${some(l.someday)}.`)
  if (!parts.length) return scope === "week" ? "Rien de noté pour cette semaine, monsieur." : "Votre liste est vide, monsieur."
  return parts.join(" ")
}

const shortClock = (time: string) => time.replace(/^0/, "").replace(":", " h ")

/** La liste projetée à l'écran, rangée par échéance. */
export function todoPanel(items: Todo[], now: Date = new Date()): PanelData {
  const l = arrange(items, now)
  const open = l.late.length + l.today.length + l.tomorrow.length + l.later.length + l.someday.length
  if (!open) return { title: "À FAIRE", subtitle: "LISTE VIDE", blocks: [{ type: "text", text: "Rien de noté. Dites « demain, appeler monsieur X » pour ajouter une tâche.", dim: true }] }
  const row = (when: string, t: Todo) => [when + (t.time ? `, ${shortClock(t.time)}` : ""), t.text]
  const rows = [
    ...l.late.map((t) => row(`en retard (${spokenDay(t.due!, now)})`, t)),
    ...l.today.map((t) => row("aujourd'hui", t)),
    ...l.tomorrow.map((t) => row("demain", t)),
    ...l.later.map((t) => row(spokenDay(t.due!, now), t)),
    ...l.someday.map((t) => row("sans date", t))
  ]
  return {
    title: "À FAIRE",
    subtitle: `${open} ${open > 1 ? "TÂCHES" : "TÂCHE"}${l.late.length ? ` · ${l.late.length} EN RETARD` : ""}`,
    blocks: [{ type: "table", head: ["QUAND", "À FAIRE"], rows: rows.slice(0, 40) }]
  }
}

export type TodoRow = { id: string; text: string; when: string; done: boolean }
export type TodoView = { late: TodoRow[]; today: TodoRow[]; tomorrow: TodoRow[]; later: TodoRow[]; someday: TodoRow[]; done: TodoRow[] }

/** La liste telle que l'appli du téléphone l'affiche : chaque tâche avec son échéance en clair. */
export function todoView(items: Todo[], now: Date = new Date()): TodoView {
  const l = arrange(items, now)
  const at = (t: Todo) => (t.time ? shortClock(t.time) : "")
  const row = (t: Todo, when: string): TodoRow => ({ id: t.id, text: t.text, when, done: Boolean(t.done) })
  const join2 = (...parts: string[]) => parts.filter(Boolean).join(", ")
  return {
    late: l.late.map((t) => row(t, join2(`prévu ${spokenDay(t.due!, now)}`, at(t)))),
    today: l.today.map((t) => row(t, at(t))),
    tomorrow: l.tomorrow.map((t) => row(t, at(t))),
    later: l.later.map((t) => row(t, join2(spokenDay(t.due!, now), at(t)))),
    someday: l.someday.map((t) => row(t, "")),
    done: l.done.slice(0, 12).map((t) => row(t, "fait"))
  }
}

/** Ce que JARVIS répond après avoir noté une tâche. */
export function spokenAdded(todo: Added, now: Date = new Date()): string {
  const when = todo.due ? ` pour ${spokenDay(todo.due, now)}${todo.time ? ` à ${spokenTime(todo.time)}` : ""}` : ""
  return `C'est noté${when}, monsieur : ${todo.text.charAt(0).toLowerCase() + todo.text.slice(1)}.`
}

// ---------------------------------------------------------------- fichier

let cache: Store | null = null
let writing: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

/** Prévenu à chaque changement de la liste (écrans, widget). */
export function onTodoChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function load(): Promise<Store> {
  if (cache) return cache
  try {
    const parsed = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
    cache = { items: Array.isArray(parsed?.items) ? parsed.items.filter((t: Todo) => t && typeof t.text === "string" && typeof t.id === "string") : [], digest: parsed?.digest, morning: parsed?.morning }
  } catch {
    cache = { items: [] }
  }
  return cache
}

async function save(store: Store): Promise<void> {
  cache = store
  writing = writing.then(async () => {
    await mkdir(DIR, { recursive: true })
    await writeFile(FILE, JSON.stringify(store, null, 2), "utf8")
  }).catch(() => {})
  await writing
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* un écran fermé ne bloque pas les autres */
    }
  }
}

/** Les tâches, sans celles cochées depuis plus de deux jours (elles quittent le fichier au passage). */
export async function todoItems(): Promise<Todo[]> {
  const store = await load()
  const cutoff = Date.now() - KEEP_DONE_MS
  const kept = store.items.filter((t) => !t.done || t.done > cutoff)
  if (kept.length !== store.items.length) await save({ ...store, items: kept })
  return kept
}

export async function addTodo(added: Added): Promise<Todo> {
  const store = await load()
  const todo: Todo = {
    id: Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, "0"),
    text: added.text.slice(0, 200),
    ...(added.due ? { due: added.due } : {}),
    ...(added.time ? { time: added.time } : {}),
    created: Date.now()
  }
  await save({ ...store, items: [...store.items, todo] })
  return todo
}

/** Coche (ou décoche) une tâche. Renvoie la tâche, ou null si elle n'existe plus. */
export async function setTodoDone(id: string, done: boolean): Promise<Todo | null> {
  const store = await load()
  const found = store.items.find((t) => t.id === id)
  if (!found) return null
  const next: Todo = { ...found }
  if (done) next.done = Date.now()
  else delete next.done
  await save({ ...store, items: store.items.map((t) => (t.id === id ? next : t)) })
  return next
}

export async function removeTodo(id: string): Promise<Todo | null> {
  const store = await load()
  const found = store.items.find((t) => t.id === id)
  if (!found) return null
  await save({ ...store, items: store.items.filter((t) => t.id !== id) })
  return found
}

/** Déplace une tâche à un autre jour (« reporte les courses à samedi »). */
export async function moveTodo(id: string, when: { due?: string; time?: string }): Promise<Todo | null> {
  const store = await load()
  const found = store.items.find((t) => t.id === id)
  if (!found) return null
  const next: Todo = { ...found, ...(when.due ? { due: when.due } : {}) }
  if (when.time) next.time = when.time
  else if (when.due) delete next.time
  delete next.reminded
  await save({ ...store, items: store.items.map((t) => (t.id === id ? next : t)) })
  return next
}

// ---------------------------------------------------------------- rappels

export type Reminder = { title: string; message: string }

/**
 * Rappels dus à cet instant, marqués comme envoyés. Deux sortes : le matin
 * (une seule notification pour tout ce qui est prévu ce jour-là ou en retard),
 * et à son heure pour une tâche qui en a une. Jamais de voix.
 */
export async function dueReminders(now: Date = new Date()): Promise<Reminder[]> {
  const store = await load()
  const today = dayKey(now)
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  const out: Reminder[] = []
  let items = store.items
  let digest = store.digest
  let changed = false

  const morning = store.morning === null ? null : typeof store.morning === "string" && /^\d{2}:\d{2}$/.test(store.morning) ? store.morning : MORNING
  if (morning && digest !== today && clock >= morning) {
    const l = arrange(items, now)
    const lines = [...l.late.map((t) => `${t.text} (en retard)`), ...l.today.map((t) => t.text + (t.time ? `, ${t.time.replace(":", " h ")}` : ""))]
    if (lines.length) out.push({ title: lines.length === 1 ? "À faire aujourd'hui" : `À faire aujourd'hui (${lines.length})`, message: lines.slice(0, 8).join("\n") + (lines.length > 8 ? `\net ${lines.length - 8} autres` : "") })
    digest = today
    changed = true
  }
  items = items.map((t) => {
    if (t.done || !t.due || !t.time || t.due !== today) return t
    const key = `${t.due} ${t.time}`
    if (t.reminded === key || clock < t.time) return t
    // Une heure passée depuis plus de deux heures (PC éteint entre-temps) : le rappel du matin suffit.
    const [h, m] = t.time.split(":").map(Number)
    if (now.getHours() * 60 + now.getMinutes() - (h * 60 + m) <= 120) out.push({ title: "À faire maintenant", message: t.text })
    changed = true
    return { ...t, reminded: key }
  })
  if (changed) await save({ ...store, items, digest })
  return out
}

let reminding: ReturnType<typeof setInterval> | null = null

/**
 * Surveille les échéances : une vérification par minute, et chaque rappel dû
 * est remis à `send` (une notification sur le téléphone, sans voix).
 */
export function startTodoReminders(send: (reminder: Reminder) => void): void {
  if (reminding) return
  const tick = () => {
    dueReminders()
      .then((list) => list.forEach(send))
      .catch(() => {})
  }
  reminding = setInterval(tick, 60_000)
  setTimeout(tick, 20_000)
}

export function stopTodoReminders(): void {
  if (reminding) clearInterval(reminding)
  reminding = null
}

/** Une ligne pour le tableau de bord et l'écran verrouillé : « À faire : 2 aujourd'hui, 1 en retard », ou vide. */
export async function todoGlance(now: Date = new Date()): Promise<string> {
  const l = arrange(await todoItems(), now)
  const parts: string[] = []
  if (l.today.length) parts.push(l.today.length === 1 ? l.today[0].text : `${l.today.length} aujourd'hui`)
  if (l.late.length) parts.push(`${l.late.length} en retard`)
  if (!parts.length && l.tomorrow.length) parts.push(l.tomorrow.length === 1 ? `demain, ${l.tomorrow[0].text.charAt(0).toLowerCase() + l.tomorrow[0].text.slice(1)}` : `${l.tomorrow.length} demain`)
  return parts.length ? `À faire : ${parts.join(", ")}` : ""
}
