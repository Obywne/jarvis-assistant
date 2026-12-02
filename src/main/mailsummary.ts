import type { PanelData } from "../shared/panel"
import { searchMail } from "./google"

/** Resume des mails importants (onglet Principal de Gmail, sans pubs ni reseaux sociaux). */
export async function mailSummary(hours = 24): Promise<{ speech: string; panel: PanelData; count: number; text: string }> {
  const days = Math.max(1, Math.ceil(hours / 24))
  const since = Date.now() - hours * 3_600_000
  const mails = (await searchMail(`category:primary newer_than:${days}d -in:sent -in:chats`, 40)).filter((m) => m.at >= since)

  const bySender = new Map<string, number>()
  for (const mail of mails) bySender.set(mail.from, (bySender.get(mail.from) ?? 0) + 1)
  const senders = [...bySender.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)

  const speech = !mails.length
    ? "Aucun mail important aujourd'hui, monsieur. Votre boite est calme."
    : `Vous avez recu ${mails.length} mail${mails.length > 1 ? "s" : ""} important${mails.length > 1 ? "s" : ""} aujourd'hui, monsieur` +
      `${senders.length ? `, notamment de ${senders.slice(0, 3).join(", ")}` : ""}. Le detail est a l'ecran.`

  const text = mails
    .slice(0, 8)
    .map((m) => `${m.from} : ${m.subject || "(sans objet)"}`)
    .join("\n")

  return {
    speech,
    count: mails.length,
    text: text || "Aucun mail important.",
    panel: {
      title: "RESUME DES MAILS",
      subtitle: `${mails.length} message${mails.length > 1 ? "s" : ""} important${mails.length > 1 ? "s" : ""} sur 24 h`,
      blocks: mails.length
        ? [
            {
              type: "table",
              head: ["HEURE", "DE", "OBJET"],
              rows: mails.slice(0, 15).map((m) => [
                new Date(m.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
                m.from.slice(0, 30),
                (m.subject || "(sans objet)").slice(0, 70)
              ])
            }
          ]
        : [{ type: "text", text: "Rien d'important ces dernieres 24 heures.", dim: true }]
    }
  }
}

/** Nombre de mails importants non lus (pour le briefing). */
export async function unreadImportant(): Promise<{ count: number; senders: string[] }> {
  const mails = await searchMail("is:unread category:primary newer_than:3d -in:sent", 25)
  return { count: mails.length, senders: [...new Set(mails.map((m) => m.from))].slice(0, 3) }
}
