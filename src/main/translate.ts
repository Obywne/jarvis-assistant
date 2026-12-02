/**
 * Traduction via MyMemory (service public et gratuit, sans compte).
 * Les textes longs sont decoupes par phrases (limite de 500 octets par appel).
 */

export const LANGUAGES: Record<string, string> = {
  fr: "français",
  en: "anglais",
  es: "espagnol",
  it: "italien",
  de: "allemand",
  pt: "portugais",
  nl: "néerlandais",
  ar: "arabe",
  ja: "japonais",
  zh: "chinois"
}

const BY_NAME: Record<string, string> = Object.fromEntries(Object.entries(LANGUAGES).map(([code, name]) => [name.normalize("NFD").replace(/[̀-ͯ]/g, ""), code]))

export const TRANSLATE = /^(?:traduis|traduire|comment\s+(?:on\s+)?dit[-\s]on|comment\s+dire)\s+(.+?)\s+en\s+(fran[cç]ais|anglais|espagnol|italien|allemand|portugais|n[ée]erlandais|arabe|japonais|chinois)\s*\??$/i

export function languageCode(name: string): string | null {
  return BY_NAME[name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")] ?? null
}

function chunks(text: string): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text]
  const out: string[] = []
  let current = ""
  for (const s of sentences) {
    if (Buffer.byteLength(current + s) > 450 && current) {
      out.push(current)
      current = ""
    }
    current += s
  }
  if (current.trim()) out.push(current)
  return out
}

export async function translate(text: string, from: string, to: string): Promise<string> {
  if (from === to) return text
  const parts: string[] = []
  for (const piece of chunks(text.trim())) {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(piece.trim())}&langpair=${from}|${to}`,
      { signal: AbortSignal.timeout(10_000) }
    )
    if (!res.ok) throw new Error(`service de traduction indisponible (${res.status})`)
    const data = (await res.json()) as { responseData?: { translatedText?: string }; responseStatus?: number | string; responseDetails?: string }
    if (Number(data.responseStatus) !== 200 || !data.responseData?.translatedText) {
      throw new Error(/QUOTA|LIMIT/i.test(data.responseDetails ?? "") ? "quota de traduction du jour atteint" : "traduction refusée")
    }
    parts.push(data.responseData.translatedText.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"))
  }
  return parts.join(" ").replace(/\s+/g, " ").trim()
}
