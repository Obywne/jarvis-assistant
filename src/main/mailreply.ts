import type { PanelData } from "../shared/panel"
import { googleAccess, gmail } from "./google"
import { fr } from "./fr"

/**
 * Reponse a un mail dictee a la voix. JARVIS ne fait que PREPARER un
 * brouillon Gmail : l'envoi exige une confirmation explicite (« envoie »).
 */

export const REPLY = /^(?:r[ée]ponds?|r[ée]pond)\s+(?:au\s+mail\s+de\s+|[àa]\s+)?(.+?)\s+(?:que|qu['’]|pour\s+(?:lui\s+)?dire\s+que|en\s+disant\s+que|:)\s*(.{3,})$/i
export const CONFIRM_SEND = fr(/^(?:oui[,\s]*)?(?:envoie(?:[-\s]le)?|vas[-\s]y|confirme|c['’]est\s+bon|ok\s+envoie)\b/i)
export const CANCEL_SEND = fr(/^(?:non|annule|laisse\s+tomber|n['’]envoie\s+pas|supprime\s+le\s+brouillon)\b/i)

type Head = { name: string; value: string }
type Message = { id: string; threadId: string; payload?: { headers?: Head[] } }

export type Draft = { id: string; to: string; subject: string; body: string; at: number }

const header = (m: Message, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ""

/** Le texte dicte devient une phrase propre, encadree d'une salutation. */
function compose(name: string, said: string): string {
  let text = said.trim().replace(/\s+/g, " ")
  text = text[0].toUpperCase() + text.slice(1)
  if (!/[.!?]$/.test(text)) text += "."
  const first = name.split(/\s+/)[0]
  return `Bonjour ${first[0].toUpperCase() + first.slice(1)},\n\n${text}\n\nBonne journée,\nChris`
}

function encodeHeader(value: string) {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`
}

export async function prepareReply(who: string, said: string): Promise<{ draft: Draft; speech: string; panel: PanelData } | { error: string }> {
  const name = who.replace(/^(?:l['’]|la\s+|le\s+)/i, "").trim()
  const list = await gmail<{ messages?: { id: string }[] }>(
    `/messages?maxResults=1&q=${encodeURIComponent(`from:(${name}) -in:sent`)}`
  )
  const id = list.messages?.[0]?.id
  if (!id) return { error: `Je ne trouve aucun mail de « ${name} », monsieur.` }

  const original = await gmail<Message>(
    `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`
  )
  const to = header(original, "Reply-To") || header(original, "From")
  const subject = /^re\s*:/i.test(header(original, "Subject")) ? header(original, "Subject") : `Re: ${header(original, "Subject")}`
  const messageId = header(original, "Message-ID")
  const references = [header(original, "References"), messageId].filter(Boolean).join(" ")
  const senderName = to.replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim() || name
  const body = compose(senderName, said)

  const raw = [
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    ...(messageId ? [`In-Reply-To: ${messageId}`, `References: ${references}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(body, "utf8").toString("base64")
  ].join("\r\n")

  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: { authorization: `Bearer ${await googleAccess()}`, "content-type": "application/json" },
    body: JSON.stringify({ message: { raw: Buffer.from(raw, "utf8").toString("base64url"), threadId: original.threadId } }),
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) return { error: `Gmail a refusé le brouillon (${res.status}).` }
  const draftId = ((await res.json()) as { id: string }).id

  const draft: Draft = { id: draftId, to, subject, body, at: Date.now() }
  return {
    draft,
    speech: `Brouillon prêt pour ${senderName.split(/\s+/)[0]}, monsieur : « ${body.split("\n\n")[1]} » Dois-je l'envoyer ?`,
    panel: {
      title: "BROUILLON DE REPONSE",
      subtitle: "Dites « envoie » pour l'envoyer, « annule » pour le supprimer",
      blocks: [
        { type: "fields", items: [{ key: "A", value: to }, { key: "OBJET", value: subject }] },
        { type: "quote", text: body }
      ]
    }
  }
}

export async function sendDraft(draft: Draft): Promise<string> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send", {
    method: "POST",
    headers: { authorization: `Bearer ${await googleAccess()}`, "content-type": "application/json" },
    body: JSON.stringify({ id: draft.id }),
    signal: AbortSignal.timeout(20_000)
  })
  return res.ok ? "Envoyé, monsieur." : `L'envoi a échoué (${res.status}). Le brouillon reste dans Gmail.`
}

export async function deleteDraft(draft: Draft): Promise<string> {
  await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${draft.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${await googleAccess()}` },
    signal: AbortSignal.timeout(20_000)
  }).catch(() => null)
  return "Brouillon supprimé, rien n'a été envoyé."
}
