import { clipHistory } from "./clipboard"
import { fr } from "./fr"

/**
 * Resume de video YouTube ou d'article : JARVIS recupere le texte (sous-titres
 * ou corps de page) et le confie au modele avec une consigne de resume.
 */

export const DIGEST = fr(/\b(?:r[ée]sume|r[ée]sum[ée]|synth[eé]tise|de\s+quoi\s+parle)\b.*\b(?:vid[ée]o|article|lien|page|youtube|ce\s+que\s+j['’]ai\s+copi[ée])\b|\b(?:r[ée]sume|synth[eé]tise)\b.*https?:\/\//i)

const URL_RE = /https?:\/\/[^\s"'<>]+/i
// JARVIS s'identifie tel qu'il est : pas de deguisement en navigateur.
const UA = { "user-agent": "JARVIS-assistant/1.0 (usage personnel)", "accept-language": "fr-FR,fr;q=0.9,en;q=0.6" }

/** Lien dans la phrase, sinon le plus recent du presse-papiers. */
export function findLink(text: string): string | null {
  const inline = URL_RE.exec(text)?.[0]
  if (inline) return inline
  for (const entry of clipHistory()) {
    const found = URL_RE.exec(entry.text)?.[0]
    if (found) return found
  }
  return null
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))

function youtubeId(url: string): string | null {
  return /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(url)?.[1] ?? null
}

/**
 * Video YouTube : sous-titres publics si YouTube les sert, sinon titre et
 * description (et on le dit). Aucun contournement des protections de YouTube.
 */
async function youtube(id: string): Promise<{ title: string; text: string; partial: boolean }> {
  const html = await (await fetch(`https://www.youtube.com/watch?v=${id}&hl=fr`, { headers: UA, signal: AbortSignal.timeout(15_000) })).text()
  const title = decode(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? "Vidéo").replace(/\s*-\s*YouTube$/, "")
  const tracks = /"captionTracks":(\[.*?\])/.exec(html)?.[1]
  if (tracks) {
    try {
      const list = JSON.parse(tracks) as { baseUrl: string; languageCode: string; kind?: string }[]
      const pick = list.find((t) => t.languageCode === "fr" && t.kind !== "asr") ?? list.find((t) => t.languageCode === "fr") ?? list.find((t) => t.languageCode === "en") ?? list[0]
      const xml = await (await fetch(pick.baseUrl, { headers: UA, signal: AbortSignal.timeout(15_000) })).text()
      const text = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => decode(decode(m[1]))).join(" ").replace(/\s+/g, " ")
      if (text) return { title, text, partial: false }
    } catch {
      /* sous-titres indisponibles */
    }
  }
  const raw = /"shortDescription":("(?:[^"\\]|\\.)*")/.exec(html)?.[1]
  const description = raw ? (JSON.parse(raw) as string) : ""
  if (!description) throw new Error("ni sous-titres ni description accessibles pour cette vidéo")
  return { title, text: description, partial: true }
}

async function article(url: string): Promise<{ title: string; text: string }> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15_000), redirect: "follow" })
  if (!res.ok) throw new Error(`page inaccessible (${res.status})`)
  const html = await res.text()
  const title = decode(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html)?.[1] ?? /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? url).trim()
  const body = /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ?? html
  const paragraphs = [...body.replace(/<(script|style|nav|footer|header|aside)[\s\S]*?<\/\1>/gi, " ").matchAll(/<(?:p|h2|h3|li)[^>]*>([\s\S]*?)<\/(?:p|h2|h3|li)>/gi)]
    .map((m) => decode(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 40)
  const text = paragraphs.join("\n")
  if (text.length < 300) throw new Error("je n'ai pas réussi à extraire le texte de cette page")
  return { title, text }
}

/** Consigne complete a confier au modele (le texte est tronque a ~14 000 caracteres). */
export async function digestPrompt(url: string): Promise<{ prompt: string; title: string; kind: string }> {
  const id = youtubeId(url)
  const source = id ? await youtube(id) : { ...(await article(url)), partial: false }
  const title = source.title.replace(/\s*\u2014\s*/g, " - ")
  const kind = id ? "vidéo" : "article"
  const clipped = source.text.length > 14_000 ? `${source.text.slice(0, 14_000)} [...]` : source.text
  const caveat = source.partial
    ? "Attention : YouTube ne fournit pas les sous-titres de cette vidéo, tu n'as que sa description. Dis-le en une phrase et résume ce que la description permet de savoir. "
    : ""
  return {
    title,
    kind,
    prompt:
      `[[jarvis:resume]] Monsieur demande le résumé de cette ${kind} : « ${title} » (${url}). ${caveat}` +
      `Projette un panneau (titre « RESUME », sous-titre = le titre) avec 5 points clés en liste, puis dis à voix haute l'essentiel en trois phrases maximum. ` +
      `N'utilise aucun autre outil que la projection. Contenu :\n\n${clipped}`
  }
}
