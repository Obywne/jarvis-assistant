import type { CalEvent } from "./calendar"

/** Anniversaires reperes dans l'agenda (« Anniversaire de Ophelie », « Anniv juju »). */
export type Birthday = { name: string; first: string; day: Date; key: string }

const TITLE = /^(?:anniv(?:ersaire)?\b\s*(?:de\s+|d['’]\s*|:\s*|-\s*)?|joyeux\s+anniversaire\b\s*(?:à\s+|a\s+)?)(.*)$/i

export function birthdaysFrom(events: CalEvent[]): Birthday[] {
  const seen = new Set<string>()
  const out: Birthday[] = []
  for (const event of events) {
    const match = TITLE.exec(event.title.trim())
    if (!match) continue
    const name = match[1].replace(/[!.?]+$/, "").trim()
    if (!name) continue
    const first = name.split(/\s+/)[0]
    const day = new Date(event.start.getFullYear(), event.start.getMonth(), event.start.getDate())
    const key = `${first.toLowerCase()}:${day.toDateString()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, first: first[0].toUpperCase() + first.slice(1), day, key })
  }
  return out
}

const TEMPLATES = [
  (n: string) => `Joyeux anniversaire ${n} ! Je te souhaite une magnifique journée, profite à fond !`,
  (n: string) => `Bon anniversaire ${n} ! Plein de bonnes choses pour cette nouvelle année, passe une super journée !`,
  (n: string) => `Joyeux anniversaire ${n} ! J'espère que ta journée sera à la hauteur. Gros bisous !`
]

/** Message pret a envoyer, varie d'une personne a l'autre. */
export function birthdayMessage(first: string): string {
  const index = [...first].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TEMPLATES.length
  return TEMPLATES[index](first)
}

/** Ouvre Messages sur l'iPhone avec le texte pre-rempli. */
export const smsLink = (message: string) => `sms:&body=${encodeURIComponent(message)}`
