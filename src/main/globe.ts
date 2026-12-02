import type { PanelData } from "../shared/panel"
import type { GlobePlace } from "../shared/types"
import { describe, forecast, parseWeather } from "./weather"
import { fr } from "./fr"

/**
 * Question meteo : lieu et jour compris. Un lieu introuvable est signale, jamais
 * remplace en silence par le lieu par defaut.
 */
export async function weatherReply(text: string): Promise<{ speech: string; panel?: PanelData } | null> {
  const request = parseWeather(text)
  if (!request) return null
  if (!request.place) return forecast(undefined, request.day)
  const found = await locate({ query: request.place, strict: false }).catch(() => null)
  if (!found) {
    return { speech: `Je ne trouve pas « ${request.place} », monsieur. Pouvez-vous me donner la ville la plus proche ?` }
  }
  const name = found.country && found.country !== "France" ? `${found.name}, ${found.country}` : found.name
  return forecast({ lat: found.lat, lon: found.lon, name }, request.day)
}

export type GlobeQuery = { query: string; strict: boolean }

const TAIL =
  fr(/\s+(?:(?:sur|dans)\s+(?:le\s+|la\s+)?(?:globe|carte|plan[eè]te|mappemonde)|aujourd['’]hui|demain|maintenant|ce\s+soir|cette\s+semaine|l[aà][-\s]bas|actuellement|en\s+ce\s+moment)\b.*$/i)

const LEAD = /^(?:(?:la\s+)?ville\s+(?:de\s+|d['’]\s*)|(?:le\s+)?pays\s+|(?:à|au|aux|en)\s+)/i

const NOT_A_PLACE =
  fr(/^(?:mes|mon|ma|tes|ton|ta|nos|vos|notre|votre|ce|cet|cette|ces|tous|toutes|tout|moi|nous|quoi|comment|si|combien|qui|que|pourquoi|une?|des|du)\b/i)

/** Regles : [motif, strict]. Strict = formulation vague, il faudra une grande ville ou un pays. */
const RULES: [RegExp, boolean][] = [
  [fr(/\bheure\s+(?:est[-\s]il\s+|il\s+est\s+|locale\s+)?(?:à|a|au|aux|en)\s+(.+)$/i), false],
  [fr(/\b(?:m[ée]t[ée]o|quel\s+temps|temps\s+(?:qu['’]il\s+fait|fait[-\s]il)|temp[ée]rature|fait[-\s]il\s+(?:beau|chaud|froid))\b.*?\s(?:à|a|au|aux|en|sur)\s+(.+)$/i), false],
  [fr(/\b(?:o[uù]\s+(?:est|se\s+trouve|se\s+situe|sont)|situe[-\s]moi|localise)\s+(.+)$/i), false],
  [fr(/\b(?:montre|affiche|zoome?|centre|emm[eè]ne)[-\s]?(?:moi|nous)?\s+(?:sur\s+)?(.+?)\s+(?:sur|dans)\s+(?:le\s+|la\s+)?(?:globe|carte|plan[eè]te|mappemonde)\b/i), false],
  [/^(?:montre|affiche|zoome?|centre)[-\s]?(?:moi)?\s+(?:sur\s+)?(.+)$/i, true]
]

export function parseGlobe(text: string): GlobeQuery | null {
  const clean = text.trim().replace(/[?.!]+$/, "")
  for (const [rule, strict] of RULES) {
    const match = rule.exec(clean)
    if (!match) continue
    const query = match[1].replace(TAIL, "").replace(LEAD, "").trim()
    if (!query || query.length > 50 || query.split(/\s+/).length > 5) return null
    if (NOT_A_PLACE.test(query)) return null
    return { query, strict }
  }
  return null
}

type Geo = {
  name: string
  latitude: number
  longitude: number
  country?: string
  admin1?: string
  timezone?: string
  population?: number
  feature_code?: string
}

async function geocode(query: string): Promise<Geo[]> {
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=fr&format=json`,
    { signal: AbortSignal.timeout(6000) }
  )
  if (!res.ok) return []
  const data = (await res.json()) as { results?: Geo[] }
  return Array.isArray(data.results) ? data.results : []
}

function important(place: Geo): boolean {
  return /^(?:PCL|PPLC|PPLA$)/.test(place.feature_code ?? "") || (place.population ?? 0) >= 100_000
}

export async function locate(request: GlobeQuery): Promise<GlobePlace | null> {
  const tries = [request.query, request.query.replace(/^(?:le|la|les|l['’])\s*/i, "")].filter(
    (value, index, all) => value && all.indexOf(value) === index
  )
  let hit: Geo | undefined
  for (const query of tries) {
    const list = await geocode(query).catch(() => [] as Geo[])
    hit = list.find((place) => !request.strict || important(place))
    if (hit) break
  }
  if (!hit) return null

  const place: GlobePlace = {
    name: hit.name,
    country: hit.country,
    region: hit.admin1 && hit.admin1 !== hit.name ? hit.admin1 : undefined,
    lat: hit.latitude,
    lon: hit.longitude,
    timezone: hit.timezone
  }

  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}` +
        `&current=temperature_2m,weather_code&timezone=auto`,
      { signal: AbortSignal.timeout(6000) }
    )
    if (res.ok) {
      const data = (await res.json()) as { current?: { temperature_2m: number; weather_code: number } }
      if (data.current) {
        place.temp = Math.round(data.current.temperature_2m)
        place.condition = describe(data.current.weather_code)
      }
    }
  } catch {
    /* la meteo reste facultative */
  }
  return place
}

export function placeSpeech(place: GlobePlace): string {
  const where = place.country && place.country !== place.name ? `${place.name}, ${place.country}` : place.name
  const parts = [`${where}.`]
  if (place.timezone) {
    try {
      const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: place.timezone })
        .format(new Date())
        .replace(":", " h ")
      parts.push(`Il est ${time} là-bas.`)
    } catch {
      /* fuseau inconnu */
    }
  }
  if (place.temp !== undefined) {
    parts.push(`${place.temp} degrés${place.condition ? `, ${place.condition.toLowerCase()}` : ""}.`)
  }
  return parts.join(" ")
}
