import type { CalEvent } from "./calendar"
import { googleAccess, gmail as gmailApi } from "./google"

/**
 * Reservations trouvees dans Gmail (hotels, locations, vols, trains, restaurants,
 * spectacles). On lit les donnees structurees schema.org que ces sites inserent
 * dans leurs e-mails : c'est ce qu'utilisent Google et Apple, rien n'est devine.
 * Pour une meme reservation, seul le message le plus recent compte (modification,
 * annulation).
 */

const SENDERS = [
  "booking.com", "airbnb.com", "airbnb.fr", "abritel.fr", "vrbo.com", "expedia.fr", "expedia.com", "hotels.com",
  "accor.com", "gites-de-france.com", "sncf-connect.com", "sncf.com", "ouigo.com", "trainline.com", "flixbus.fr",
  "blablacar.fr", "airfrance.fr", "airfrance.com", "easyjet.com", "ryanair.com", "transavia.com", "vueling.com",
  "volotea.com", "lafourchette.com", "thefork.fr", "thefork.com", "ticketmaster.fr", "fnacspectacles.com"
]
const QUERY = `newer_than:400d (category:reservations OR from:(${SENDERS.join(" OR ")}))`
const CALENDAR = "Reservations (Gmail)"
const LIST_TTL = 30 * 60_000

type Node = Record<string, any>
type Found = { key: string; at: number; cancelled: boolean; event: CalEvent | null }

const parsedMessages = new Map<string, Found[]>()
let snapshot: { events: CalEvent[]; until: number } | null = null
let stats = { scanned: 0, withData: 0, cancelled: 0 }

const gmail = <T>(path: string, _token?: string) => gmailApi<T>(path)

function typeName(node: Node): string {
  const raw = Array.isArray(node["@type"]) ? node["@type"][0] : node["@type"]
  return String(raw ?? "").split(/[/#]/).pop() ?? ""
}

function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (value && typeof value === "object") {
    const node = value as Node
    return node["@graph"] ? nodes(node["@graph"]) : [node]
  }
  return []
}

const text = (value: unknown): string => {
  if (typeof value === "string") return value.trim()
  if (value && typeof value === "object") return text((value as Node).name ?? (value as Node).iataCode ?? "")
  return ""
}

/** "2026-11-05" = jour entier en heure locale ; avec une heure = instant precis. */
function when(value: unknown): { date: Date; dayOnly: boolean } | null {
  const raw = String(value ?? "").trim()
  if (!raw) return null
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (day) return { date: new Date(+day[1], +day[2] - 1, +day[3]), dayOnly: true }
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : { date, dayOnly: false }
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

function toEvent(node: Node): CalEvent | null {
  const type = typeName(node)
  const target: Node = node.reservationFor ?? {}
  const make = (title: string, startRaw: unknown, endRaw: unknown, location?: string, wholeDays = false): CalEvent | null => {
    const start = when(startRaw)
    if (!start || !title) return null
    const end = when(endRaw)
    if (wholeDays || start.dayOnly) {
      const first = startOfDay(start.date)
      const last = end ? startOfDay(end.date) : first
      return { start: first, end: addDays(last, 1), allDay: true, title, location, calendar: CALENDAR }
    }
    return { start: start.date, end: end?.date ?? null, allDay: false, title, location, calendar: CALENDAR }
  }

  switch (type) {
    case "LodgingReservation":
      return make(`Séjour : ${text(target) || "hébergement"}`, node.checkinDate ?? node.checkinTime, node.checkoutDate ?? node.checkoutTime, text(target.address), true)
    case "FlightReservation": {
      const airline = text(target.airline)
      const number = String(target.flightNumber ?? "").trim()
      const route = [text(target.departureAirport), text(target.arrivalAirport)].filter(Boolean).join(" vers ")
      return make(`Vol ${[airline, number].filter(Boolean).join(" ")}${route ? `, ${route}` : ""}`.trim(), target.departureTime, target.arrivalTime, text(target.departureAirport))
    }
    case "TrainReservation":
    case "BusReservation": {
      const label = type === "TrainReservation" ? "Train" : "Car"
      const route = [text(target.departureStation ?? target.departureBusStop), text(target.arrivalStation ?? target.arrivalBusStop)].filter(Boolean).join(" vers ")
      return make(`${label}${route ? ` ${route}` : ""}`, target.departureTime, target.arrivalTime, text(target.departureStation ?? target.departureBusStop))
    }
    case "FoodEstablishmentReservation":
      return make(`Restaurant : ${text(target) || "réservation"}`, node.startTime ?? node.startDate, node.endTime, text(target.address))
    case "EventReservation":
      return make(text(target) || "Événement", target.startDate, target.endDate, text(target.location))
    case "RentalCarReservation":
      return make(`Location de voiture${text(node.provider) ? ` ${text(node.provider)}` : ""}`, node.pickupTime, node.dropoffTime, text(node.pickupLocation))
    default:
      return null
  }
}

/**
 * Variante « microdata » des memes donnees : attributs itemtype / itemprop dans
 * le HTML. On reconstruit un noeud schema.org a partir des proprietes trouvees.
 */
function microdata(html: string): Node[] {
  const type = /itemtype=["'][^"']*schema\.org\/(\w*Reservation)["']/i.exec(html)?.[1]
  if (!type) return []
  const props: Record<string, string[]> = {}
  const tag = /<[^>]*\bitemprop=["']([\w]+)["'][^>]*>/gi
  for (const match of html.matchAll(tag)) {
    const value = /\b(?:content|datetime|href)=["']([^"']*)["']/i.exec(match[0])?.[1]
    const after = value ?? /^([^<]{1,200})/.exec(html.slice((match.index ?? 0) + match[0].length))?.[1]?.trim()
    if (after) (props[match[1]] ??= []).push(after)
  }
  const first = (key: string) => props[key]?.[0]
  return [
    {
      "@type": type,
      reservationNumber: first("reservationNumber"),
      reservationStatus: first("reservationStatus"),
      checkinDate: first("checkinDate") ?? first("checkinTime"),
      checkoutDate: first("checkoutDate") ?? first("checkoutTime"),
      startTime: first("startTime"),
      reservationFor: {
        name: props.name?.find((n) => n && !/^https?:/.test(n)),
        address: first("streetAddress") ?? first("addressLocality"),
        departureTime: first("departureTime"),
        arrivalTime: first("arrivalTime"),
        startDate: first("startDate"),
        endDate: first("endDate")
      }
    }
  ]
}

function htmlParts(part: Node | undefined, out: Node[] = []): Node[] {
  if (!part) return out
  if (part.mimeType === "text/html") out.push(part)
  for (const child of part.parts ?? []) htmlParts(child, out)
  return out
}

async function readMessage(id: string, token: string): Promise<Found[]> {
  const known = parsedMessages.get(id)
  if (known) return known
  const message = await gmail<Node>(`/messages/${id}?format=full`, token)
  const at = Number(message.internalDate ?? 0)
  const found: Found[] = []
  for (const part of htmlParts(message.payload)) {
    let data: string | undefined = part.body?.data
    if (!data && part.body?.attachmentId) {
      data = (await gmail<Node>(`/messages/${id}/attachments/${part.body.attachmentId}`, token)).data
    }
    if (!data) continue
    const html = Buffer.from(data, "base64url").toString("utf8")
    const candidates: Node[] = []
    for (const match of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        candidates.push(...nodes(JSON.parse(match[1].trim())))
      } catch {
        /* bloc illisible */
      }
    }
    if (!candidates.length) candidates.push(...microdata(html))
    {
      for (const node of candidates) {
        if (!/Reservation$/.test(typeName(node))) continue
        const event = toEvent(node)
        const key = String(node.reservationNumber ?? "").trim() || `${typeName(node)}:${event?.title}:${event?.start.getTime()}`
        const cancelled = /Cancel/i.test(String(node.reservationStatus ?? ""))
        found.push({ key, at, cancelled, event })
      }
    }
  }
  parsedMessages.set(id, found)
  return found
}

async function allReservations(): Promise<CalEvent[]> {
  if (snapshot && Date.now() < snapshot.until) return snapshot.events
  const token = await googleAccess()
  const list = await gmail<{ messages?: { id: string }[] }>(`/messages?maxResults=60&q=${encodeURIComponent(QUERY)}`, token)
  const latest = new Map<string, Found>()
  stats = { scanned: 0, withData: 0, cancelled: 0 }
  for (const { id } of list.messages ?? []) {
    try {
      const items = await readMessage(id, token)
      stats.scanned++
      if (items.length) stats.withData++
      for (const item of items) {
        // Un message sans dates exploitables ne doit pas effacer une version valide.
        if (!item.cancelled && !item.event) continue
        const previous = latest.get(item.key)
        if (!previous || item.at >= previous.at) latest.set(item.key, item)
      }
    } catch {
      /* message illisible : on passe au suivant */
    }
  }
  stats.cancelled = [...latest.values()].filter((item) => item.cancelled).length
  const events = [...latest.values()].filter((item) => !item.cancelled && item.event).map((item) => item.event!)
  snapshot = { events, until: Date.now() + LIST_TTL }
  return events
}

/** Bilan lisible : ce que JARVIS a detecte dans Gmail (titres et dates seulement). */
export async function reservationReport(): Promise<string> {
  snapshot = null
  const events = await allReservations()
  const day = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })
  const lines = events
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((e) => `${day(e.start)}${e.end ? ` au ${day(new Date(e.end.getTime() - (e.allDay ? 86_400_000 : 0)))}` : ""} : ${e.title}`)
  return [
    `${stats.scanned} e-mails de reservation analyses, ${stats.withData} avec donnees structurees, ${stats.cancelled} reservation(s) annulee(s).`,
    ...(lines.length ? lines : ["Aucune reservation active detectee."])
  ].join("\n")
}

export async function gmailReservations(from: Date, to: Date): Promise<CalEvent[]> {
  try {
    const events = await allReservations()
    return events.filter((event) => {
      const end = event.end ?? new Date(event.start.getTime() + 60 * 60_000)
      return event.start < to && end > from
    })
  } catch {
    return []
  }
}
