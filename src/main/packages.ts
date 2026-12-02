import type { PanelData } from "../shared/panel"
import { searchMail, type MailHead } from "./google"

/**
 * Suivi de colis a partir des e-mails des transporteurs et marchands. On ne lit
 * que l'objet et l'apercu des messages : l'etat se deduit des formulations
 * habituelles (expedie, en cours de livraison, en point relais, livre).
 */

export type ParcelStatus = "commande" | "expedie" | "aujourdhui" | "relais" | "livre"
export type Parcel = { key: string; merchant: string; status: ParcelStatus; at: number; subject: string }

const QUERY =
  "newer_than:21d -in:sent (from:(amazon OR colissimo OR laposte OR chronopost OR dpd OR ups OR dhl OR fedex OR mondialrelay OR " +
  "\"mondial relay\" OR gls OR colisprive OR relaiscolis OR vinted OR cdiscount OR fnac OR darty OR aliexpress OR temu OR shein OR " +
  "leboncoin OR boulanger OR zalando OR decathlon OR ldlc OR ikea) OR subject:(colis OR livraison OR expedie OR expédié OR expédition OR shipped))"

const LABEL: Record<ParcelStatus, string> = {
  commande: "commande enregistree",
  expedie: "en route",
  aujourdhui: "livraison aujourd'hui",
  relais: "a retirer en point relais",
  livre: "livre"
}

function statusOf(text: string): ParcelStatus | null {
  if (/(?:a|ont|est|sont) (?:bien )?(?:été )?(?:livr|remis|déposé)|\bdelivered\b|colis (?:a été )?livré|livraison effectuée/i.test(text)) return "livre"
  if (/point relais|disponible (?:au|en|dans)|à retirer|prêt à être retiré|locker|consigne|pickup/i.test(text)) return "relais"
  if (/aujourd['’]hui|en cours de livraison|out for delivery|en tournée|arrive today|livré ce jour/i.test(text)) return "aujourdhui"
  if (/expédi|shipped|en route|en transit|pris en charge|en chemin|acheminement|a quitté|dispatched/i.test(text)) return "expedie"
  if (/commande (?:confirmée|reçue|validée|enregistrée)|order (?:confirm|received)|merci pour votre commande/i.test(text)) return "commande"
  return null
}

const RANK: Record<ParcelStatus, number> = { commande: 0, expedie: 1, aujourdhui: 2, relais: 3, livre: 4 }

function merchantOf(mail: MailHead): string {
  const name = mail.from.replace(/\b(?:no-?reply|ne-pas-repondre|notification[s]?|info|service client)\b/gi, "").trim()
  return (name || mail.from).slice(0, 40)
}

function keyOf(mail: MailHead, merchant: string): string {
  const tracking = /\b(?=[A-Z0-9]*\d)[A-Z0-9]{10,22}\b/.exec(`${mail.subject} ${mail.snippet}`)?.[0]
  // Sans numero de suivi, un meme expediteur (« Chronopost », « Chronopost Pickup ») = un meme colis.
  return tracking ?? `from:${merchant.toLowerCase().split(/\s+/)[0]}`
}

let cache: { parcels: Parcel[]; until: number } | null = null

export async function parcels(force = false): Promise<Parcel[]> {
  if (!force && cache && Date.now() < cache.until) return cache.parcels
  const mails = await searchMail(QUERY, 40)
  const latest = new Map<string, Parcel>()
  for (const mail of mails.sort((a, b) => a.at - b.at)) {
    const status = statusOf(`${mail.subject} ${mail.snippet}`)
    if (!status) continue
    const merchant = merchantOf(mail)
    const key = keyOf(mail, merchant)
    const previous = latest.get(key)
    // Un message plus recent fait foi, sauf s'il fait reculer l'etat (rappel de commande apres expedition).
    if (previous && RANK[status] < RANK[previous.status] && previous.status !== "livre") continue
    latest.set(key, { key, merchant, status, at: mail.at, subject: mail.subject })
  }
  const twoDays = Date.now() - 2 * 86_400_000
  const tenDays = Date.now() - 10 * 86_400_000
  const list = [...latest.values()]
    .filter((p) => (p.status !== "livre" || p.at > twoDays) && (p.status !== "relais" || p.at > tenDays))
    .sort((a, b) => RANK[b.status] - RANK[a.status] || b.at - a.at)
  cache = { parcels: list, until: Date.now() + 15 * 60_000 }
  return list
}

export function parcelSpeech(list: Parcel[]): string {
  const active = list.filter((p) => p.status !== "livre")
  if (!active.length) return "Aucun colis en cours, monsieur."
  const parts = active.slice(0, 4).map((p) => `${p.merchant}, ${LABEL[p.status]}`)
  return `${active.length} colis en cours, monsieur : ${parts.join(" ; ")}.`
}

export function parcelPanel(list: Parcel[]): PanelData {
  return {
    title: "COLIS",
    subtitle: `${list.filter((p) => p.status !== "livre").length} en cours`,
    blocks: list.length
      ? [
          {
            type: "table",
            head: ["EXPEDITEUR", "ETAT", "DERNIER MESSAGE"],
            rows: list.map((p) => [p.merchant, LABEL[p.status].toUpperCase(), new Date(p.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })])
          }
        ]
      : [{ type: "text", text: "Aucun colis suivi ces trois dernieres semaines.", dim: true }]
  }
}

export { LABEL as PARCEL_LABEL }
