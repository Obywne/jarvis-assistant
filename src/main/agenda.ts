import type { PanelData } from "../shared/panel"
import type { CalEvent } from "./calendar"
import { fr } from "./fr"

/**
 * Interprétation des demandes d'agenda et mise en forme des réponses.
 * Séparé du client CalDAV : ici, rien que du langage et de l'affichage.
 */
export type Span = { from: Date; to: Date; label: string }

const startOfDay = (date: Date) => {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy
}

const addDays = (date: Date, days: number) => {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

// « agenda », « calendrier » ou « rendez-vous » se glissaient dans n'importe
// quelle phrase et déclenchaient une réponse d'agenda hors sujet. On exige
// désormais une formulation qui demande vraiment l'agenda.
const AGENDA = fr(/\b(?:agenda|calendrier|emploi\s+du\s+temps|rendez[-\s]?vous)\b/i)
const POSSESSIVE = fr(
  /\b(?:mon|mes|ma|notre|nos|l['’]\s*)\s*(?:agenda|calendrier|rendez[-\s]?vous|planning|programme|emploi\s+du\s+temps)\b/i
)
const WHAT = fr(
  /\b(?:j['’]ai\s+quoi|qu['’]est[-\s]ce\s+que\s+j['’]ai|quoi\s+de\s+pr[ée]vu|ai[-\s]je\s+(?:des\s+|un\s+|une\s+)?(?:rendez|quelque\s+chose|quoi\s+de\s+pr[ée]vu))\b/i
)
// « est-ce que j'ai des rendez-vous demain » : la question dite, sans point d'interrogation (l'oreille ne l'ecrit pas toujours).
const CONSULT = fr(/\b(?:montre|affiche|voir|regarde|liste|quels?|quelles?|combien|est[-\s]ce\s+que\s+j['’]ai|est[-\s]ce\s+qu['’]il\s+y\s+a|j['’]ai\s+(?:des|un|une)\s+rendez)\b/i)
const TIME = fr(
  /\b(?:aujourd['’]?hui|demain|apr[èe]s[-\s]demain|cette\s+semaine|ce\s+mois|ce\s+matin|ce\s+soir|cet\s+apr[èe]s[-\s]midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|prochains?\s+jours?)\b/i
)
/** Mots d'un autre sujet : la phrase ne parle alors pas de l'agenda. */
const OFFTOPIC = fr(
  /\b(?:pc|processeur|cpu|disque|m[ée]moire|ram|batterie|micro|voix|code|logiciel|application|fichier|dossier|r[ée]seau|wifi|alarme|rappel|minuteur)\b/i
)

/** Reconnaît « j'ai quoi aujourd'hui / demain / cette semaine ». */
export function parseAgenda(text: string): Span | null {
  const q = text.trim()
  const named = AGENDA.test(q) || POSSESSIVE.test(q)
  // Sans mot d'agenda, il faut au moins « qu'est-ce que j'ai » + un jour :
  // sinon « qu'est-ce que j'ai comme problème » serait pris pour de l'agenda.
  if (!named && !(WHAT.test(q) && TIME.test(q))) return null
  if (OFFTOPIC.test(q)) return null
  // Un simple mot ne suffit pas : il faut une intention de consultation, ou
  // une question explicite (« j'ai un rendez-vous demain ? »).
  if (named && !WHAT.test(q) && !POSSESSIVE.test(q) && !CONSULT.test(q) && !/\?\s*$/.test(q)) return null
  // « mets une alarme pour le rendez-vous dentiste » parle d'une alarme, pas
  // de consulter l'agenda : la pose d'alarme est prioritaire.
  if (/\b(?:alarmes?|r[ée]veil|rappel|pr[ée]vien|minuteur|sonne)/i.test(q)) return null

  const today = startOfDay(new Date())

  if (/\bapr[èe]s[-\s]demain\b/i.test(q)) {
    const day = addDays(today, 2)
    return { from: day, to: addDays(day, 1), label: "après-demain" }
  }
  if (/\bdemain\b/i.test(q)) {
    const day = addDays(today, 1)
    return { from: day, to: addDays(day, 1), label: "demain" }
  }
  if (/\b(?:cette semaine|la semaine|7 jours|prochains jours)\b/i.test(q)) {
    return { from: today, to: addDays(today, 7), label: "cette semaine" }
  }
  if (/\b(?:ce mois|du mois|30 jours)\b/i.test(q)) {
    return { from: today, to: addDays(today, 31), label: "ce mois-ci" }
  }
  if (/\baujourd['’]?hui\b|\bce (?:matin|soir)\b|\bcet apr[èe]s[-\s]midi\b/i.test(q)) {
    return { from: today, to: addDays(today, 1), label: "aujourd'hui" }
  }
  // Question générale (« ai-je des rendez-vous ? ») : on regarde devant soi,
  // sans quoi un rendez-vous de la semaine prochaine passerait pour inexistant.
  return { from: today, to: addDays(today, 90), label: UPCOMING }
}

export const UPCOMING = "à venir"

const hhmm = (date: Date) =>
  date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")

const dayLabel = (date: Date) =>
  date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })

/** Réponse parlée : brève, le détail reste à l'écran. */
export function agendaSpeech(events: CalEvent[], label: string): string {
  if (!events.length) {
    return label === UPCOMING
      ? "Aucun rendez-vous dans les trois prochains mois, monsieur."
      : `Rien de prévu ${label}, monsieur.`
  }

  const first = events[0]
  if (label === UPCOMING) {
    const day = first.start.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })
    const at = first.allDay ? "" : `, à ${hhmm(first.start)}`
    const more = events.length > 1 ? ` Il y en a ${events.length} au total, le détail est à l'écran.` : ""
    return `Votre prochain rendez-vous, monsieur : ${first.title}, le ${day}${at}.${more}`
  }
  const when = first.allDay ? "toute la journée" : `à ${hhmm(first.start)}`
  if (events.length === 1) return `Un seul rendez-vous ${label}, monsieur : ${first.title}, ${when}.`

  return `${events.length} rendez-vous ${label}, monsieur. Le premier : ${first.title}, ${when}. Le détail est à l'écran.`
}

export function agendaPanel(events: CalEvent[], label: string): PanelData {
  if (!events.length) {
    return {
      title: "AGENDA",
      subtitle: label.toUpperCase(),
      blocks: [{ type: "text", text: `Aucun rendez-vous ${label}.`, dim: true }]
    }
  }

  const multiDay = new Set(events.map((e) => e.start.toDateString())).size > 1

  return {
    title: "AGENDA",
    subtitle: `${label.toUpperCase()} · ${events.length} rendez-vous`,
    blocks: [
      {
        type: "table",
        head: multiDay ? ["JOUR", "HEURE", "RENDEZ-VOUS", "LIEU"] : ["HEURE", "RENDEZ-VOUS", "LIEU"],
        rows: events.slice(0, 30).map((event) => {
          const time = event.allDay
            ? "journée"
            : `${hhmm(event.start)}${event.end && !event.allDay ? ` – ${hhmm(event.end)}` : ""}`
          const row = [time, event.title, event.location ?? "-"]
          return multiDay ? [dayLabel(event.start), ...row] : row
        })
      }
    ]
  }
}
