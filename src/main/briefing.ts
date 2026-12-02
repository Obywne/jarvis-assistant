import type { PanelBlock, PanelData } from "../shared/panel"
import { agendaSpeech } from "./agenda"
import { events } from "./calendar"
import { unreadImportant } from "./mailsummary"
import { PARCEL_LABEL, parcels } from "./packages"
import { getHosts, testConnection } from "./remote"
import { forecast } from "./weather"
import { ARRIVAL_MARGIN_MIN, tripTo } from "./travel"
import { birthdaysFrom } from "./birthdays"

/** Chaque rubrique a son delai : une source lente ne retarde pas tout le briefing. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))])
}

const greeting = (hour: number) => (hour < 12 ? "Bonjour" : hour < 18 ? "Bon apres-midi" : "Bonsoir")

/** Le point de la journee, : meteo, agenda, mails, colis, PC fixe. */
export async function briefing(): Promise<{ speech: string; panel: PanelData }> {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const tomorrow = new Date(today.getTime() + 86_400_000)
  const host = getHosts()[0]

  const [weather, agenda, mails, parcelList, fix] = await Promise.all([
    within(forecast(), 8000),
    within(events(today, tomorrow), 10_000),
    within(unreadImportant(), 10_000),
    within(parcels(), 12_000),
    host ? within(testConnection(host), 12_000) : Promise.resolve(null)
  ])

  const time = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")
  const date = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })
  const speech: string[] = [`${greeting(now.getHours())}, monsieur. Il est ${time}, nous sommes le ${date}.`]
  const blocks: PanelBlock[] = []

  if (weather) {
    speech.push(weather.speech.split(". ")[0] + ".")
    const stats = weather.panel.blocks.find((b) => b.type === "stats")
    if (stats) blocks.push({ type: "heading", text: "METEO" }, stats)
  }

  if (agenda) {
    speech.push(agendaSpeech(agenda, "aujourd'hui"))
    blocks.push({ type: "heading", text: "AGENDA DU JOUR" })
    blocks.push(
      agenda.length
        ? {
            type: "list",
            items: agenda.map(
              (e) =>
                `${e.allDay ? "Journee" : e.start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} : ${e.title}`
            )
          }
        : { type: "text", text: "Rien de prevu.", dim: true }
    )
  }

  if (agenda) {
    // Heure de depart conseillee pour les rendez-vous a venir avec une adresse.
    for (const event of agenda.filter((e) => !e.allDay && e.location && e.start.getTime() > now.getTime()).slice(0, 2)) {
      const trip = await within(tripTo(event.location!), 15_000)
      if (!trip) continue
      const leave = new Date(event.start.getTime() - (trip.minutes + ARRIVAL_MARGIN_MIN) * 60_000)
      const at = leave.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
      speech.push(`Pour ${event.title}, partez vers ${at.replace(":", " h ")}, ${trip.minutes} minutes de route.`)
      blocks.push({ type: "text", text: `Depart conseille ${at} pour ${event.title} (${trip.minutes} min, ${trip.km} km)` })
    }
    const birthdays = birthdaysFrom(agenda)
    if (birthdays.length) {
      speech.push(`C'est l'anniversaire de ${birthdays.map((b) => b.name).join(" et de ")} aujourd'hui.`)
    }
  }

  if (mails) {
    speech.push(
      mails.count
        ? `${mails.count} mail${mails.count > 1 ? "s" : ""} important${mails.count > 1 ? "s" : ""} non lu${mails.count > 1 ? "s" : ""}${mails.senders.length ? `, dont ${mails.senders.slice(0, 2).join(" et ")}` : ""}.`
        : "Aucun mail important en attente."
    )
    blocks.push({ type: "heading", text: "MAILS" }, {
      type: "stats",
      items: [{ label: "importants non lus", value: String(mails.count), accent: mails.count > 0 }]
    })
  }

  if (parcelList) {
    const active = parcelList.filter((p) => p.status !== "livre")
    const urgent = active.filter((p) => p.status === "aujourdhui" || p.status === "relais")
    if (urgent.length) speech.push(urgent.map((p) => `Colis ${p.merchant} : ${PARCEL_LABEL[p.status]}.`).join(" "))
    if (active.length) {
      blocks.push({ type: "heading", text: "COLIS" }, { type: "list", items: active.map((p) => `${p.merchant} : ${PARCEL_LABEL[p.status]}`) })
    }
  }

  if (host) {
    const online = Boolean(fix?.ok)
    speech.push(online ? "Le PC fixe est en ligne." : "Le PC fixe ne repond pas.")
    blocks.push({ type: "heading", text: "PC FIXE" }, { type: "text", text: online ? "En ligne" : "Hors ligne ou injoignable", dim: !online })
  }

  return {
    speech: speech.join(" "),
    panel: { title: "BRIEFING", subtitle: `${date} - ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`, blocks }
  }
}
