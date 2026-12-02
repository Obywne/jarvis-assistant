import type { PanelData } from "../shared/panel"
import { searchMail } from "./google"

/**
 * Factures et abonnements reperes dans Gmail (objet et apercu seulement).
 * Un expediteur qui facture a intervalle regulier devient un abonnement :
 * mensuel, trimestriel ou annuel, avec la date estimee du prochain prelevement.
 */

const QUERY =
  "newer_than:400d -in:sent -category:promotions -category:social " +
  "(facture OR invoice OR prélèvement OR prelevement OR \"votre abonnement\" OR renouvellement OR receipt OR reçu OR \"avis d'échéance\" OR échéance OR paiement OR payment)"

export type Subscription = {
  merchant: string
  period: "mensuel" | "trimestriel" | "annuel"
  /** null quand aucun mail ne cite le montant. */
  amount: number | null
  monthly: number | null
  last: number
  next: number
}

const AMOUNT = /(\d{1,4}(?:[ . ]\d{3})*[,.]\d{2})\s?(?:€|eur\b|euros?\b)|(?:€|eur\b)\s?(\d{1,4}(?:[ . ]\d{3})*[,.]\d{2})/i

function amountOf(text: string): number | null {
  const match = AMOUNT.exec(text)
  const raw = match?.[1] ?? match?.[2]
  if (!raw) return null
  const value = Number(raw.replace(/[ . ](?=\d{3}\b)/g, "").replace(",", "."))
  return Number.isFinite(value) && value > 0 && value < 5000 ? value : null
}

function merchantOf(from: string): string {
  const clean = from.replace(/\b(?:no-?reply|noreply|ne-pas-repondre|facturation|billing|factures?|notification[s]?|service client|team|equipe|équipe)\b/gi, "").replace(/\s+/g, " ").trim()
  return (clean || from).slice(0, 32)
}

const DAY = 86_400_000
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

let cache: { list: Subscription[]; until: number } | null = null
export const billStats = { mails: 0, withAmount: 0, merchants: 0 }

export async function subscriptions(force = false): Promise<Subscription[]> {
  if (!force && cache && Date.now() < cache.until) return cache.list
  const mails = await searchMail(QUERY, 80)
  const byMerchant = new Map<string, { name: string; items: { at: number; amount: number | null }[] }>()
  for (const mail of mails) {
    const amount = amountOf(`${mail.subject} ${mail.snippet}`)
    const name = merchantOf(mail.from)
    const key = name.toLowerCase().split(/\s+/)[0]
    const entry = byMerchant.get(key) ?? { name, items: [] }
    // Plusieurs mails pour un meme prelevement (facture, recu, rappel) : un seul passage par 10 jours.
    const near = entry.items.find((i) => Math.abs(i.at - mail.at) < 10 * DAY)
    if (near) {
      if (near.amount === null && amount !== null) near.amount = amount
    } else {
      entry.items.push({ at: mail.at, amount })
    }
    byMerchant.set(key, entry)
  }

  billStats.mails = mails.length
  billStats.withAmount = [...byMerchant.values()].reduce((s, m) => s + m.items.filter((i) => i.amount !== null).length, 0)
  billStats.merchants = byMerchant.size
  const list: Subscription[] = []
  for (const { name, items } of byMerchant.values()) {
    if (items.length < 2) continue
    items.sort((a, b) => a.at - b.at)
    const gaps = items.slice(1).map((item, i) => (item.at - items[i].at) / DAY)
    const gap = median(gaps)
    const period = gap >= 25 && gap <= 36 ? "mensuel" : gap >= 80 && gap <= 100 ? "trimestriel" : gap >= 330 && gap <= 400 ? "annuel" : null
    if (!period) continue
    const known = items.filter((i) => i.amount !== null).slice(-3) as { at: number; amount: number }[]
    const amount = known.length ? Math.round((known.reduce((s, i) => s + i.amount, 0) / known.length) * 100) / 100 : null
    const months = period === "mensuel" ? 1 : period === "trimestriel" ? 3 : 12
    const last = items[items.length - 1].at
    // Un abonnement sans facture depuis deux periodes est sans doute resilie.
    if (Date.now() - last > gap * 2 * DAY) continue
    list.push({ merchant: name, period, amount, monthly: amount === null ? null : Math.round((amount / months) * 100) / 100, last, next: last + gap * DAY })
  }
  list.sort((a, b) => a.next - b.next)
  cache = { list, until: Date.now() + 6 * 3_600_000 }
  return list
}

const euros = (value: number) => `${value.toFixed(2).replace(".", ",")} €`
const day = (at: number) => new Date(at).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })

export function subscriptionsReply(list: Subscription[]): { speech: string; panel: PanelData } {
  const total = Math.round(list.reduce((s, x) => s + (x.monthly ?? 0), 0) * 100) / 100
  const unknown = list.filter((x) => x.amount === null).length
  const upcoming = list.find((x) => x.next >= Date.now() - DAY)
  const speech = !list.length
    ? `Je n'ai repéré aucun abonnement régulier dans vos mails, monsieur : ${billStats.mails} factures lues, chez ${billStats.merchants} expéditeurs, sans rythme régulier.`
    : `J'ai repéré ${list.length} abonnement${list.length > 1 ? "s" : ""}, monsieur` +
      (total ? `, au moins ${euros(total)} par mois` : "") +
      (unknown ? ` (${unknown} sans montant dans les mails)` : "") +
      "." +
      (upcoming ? ` Le prochain : ${upcoming.merchant}${upcoming.amount !== null ? `, ${euros(upcoming.amount)}` : ""}, vers le ${day(upcoming.next)}.` : "")
  return {
    speech,
    panel: {
      title: "ABONNEMENTS",
      subtitle: `${euros(total)} par mois (estimation d'apres vos factures)`,
      blocks: list.length
        ? [
            { type: "stats", items: [{ label: "par mois", value: euros(total), accent: true }, { label: "par an", value: euros(total * 12) }] },
            {
              type: "table",
              head: ["SERVICE", "RYTHME", "MONTANT", "PROCHAIN"],
              rows: list.map((x) => [x.merchant, x.period, x.amount === null ? "?" : euros(x.amount), day(x.next)])
            }
          ]
        : [{ type: "text", text: "Aucune facture recurrente trouvee sur les 13 derniers mois.", dim: true }]
    }
  }
}

export { euros }
