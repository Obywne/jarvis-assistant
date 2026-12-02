/**
 * Meteo instantanee via Open-Meteo (gratuit, sans cle API).
 * Comprend le lieu (« a l'ile de Re ») et le jour (« demain », « samedi »).
 * Repond en ~300 ms, sans passer par Claude.
 */
import type { PanelData } from "../shared/panel"
import { fr } from "./fr"

const WMO: Record<number, string> = {
  0: "Ciel dégagé",
  1: "Plutôt dégagé",
  2: "Partiellement nuageux",
  3: "Couvert",
  45: "Brouillard",
  48: "Brouillard givrant",
  51: "Bruine légère",
  53: "Bruine",
  55: "Bruine forte",
  56: "Bruine verglaçante",
  57: "Bruine verglaçante forte",
  61: "Pluie légère",
  63: "Pluie",
  65: "Forte pluie",
  66: "Pluie verglaçante",
  67: "Forte pluie verglaçante",
  71: "Neige légère",
  73: "Neige",
  75: "Forte neige",
  77: "Grains de neige",
  80: "Averses légères",
  81: "Averses",
  82: "Fortes averses",
  85: "Averses de neige",
  86: "Fortes averses de neige",
  95: "Orage",
  96: "Orage avec grêle légère",
  99: "Orage avec forte grêle"
}

function desc(code: number): string {
  return WMO[code] ?? `Code ${code}`
}

const JOUR_FR = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."]
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"]

// Paris par defaut, tant que le lieu de l'utilisateur n'est pas connu.
let lat = 48.86
let lon = 2.35
let city = "Paris"

export function getLocation() {
  return { lat, lon, city }
}

export const describe = desc

export function setLocation(latitude: number, longitude: number, name?: string) {
  lat = latitude
  lon = longitude
  if (name) city = name
}

export type WeatherPlace = { lat: number; lon: number; name: string }

/** Previsions pour un lieu (lieu par defaut sinon) et un jour (0 = aujourd'hui, jusqu'a 6). */
export async function forecast(place?: WeatherPlace, day = 0): Promise<{ speech: string; panel: PanelData }> {
  const where = place ?? { lat, lon, name: city }
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${where.lat}&longitude=${where.lon}` +
    `&current=temperature_2m,wind_speed_10m,weather_code` +
    `&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,wind_speed_10m_max` +
    `&timezone=auto&forecast_days=7&past_days=2`

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`)
  const data = (await res.json()) as {
    current: { temperature_2m: number; wind_speed_10m: number; weather_code: number }
    hourly: { time: string[]; temperature_2m: number[] }
    daily: {
      time: string[]
      temperature_2m_max: number[]
      temperature_2m_min: number[]
      weather_code: number[]
      precipitation_probability_max: (number | null)[]
      wind_speed_10m_max: number[]
    }
  }

  // Les deux premiers jours renvoyes sont hier et avant-hier (past_days=2).
  const PAST = 2
  const d = data.daily
  const i = Math.max(0, Math.min(day + PAST, d.time.length - 1))
  const offset = i - PAST
  const at = /^[ÎI]les?\s/i.test(where.name) ? `sur l'${where.name}` : `à ${where.name}`
  const min = Math.round(d.temperature_2m_min[i])
  const max = Math.round(d.temperature_2m_max[i])
  const rain = d.precipitation_probability_max[i] ?? 0
  const gust = Math.round(d.wind_speed_10m_max[i])
  const [y, m, dd] = d.time[i].split("-").map(Number)
  const date = new Date(y, m - 1, dd)
  const label =
    offset === -2 ? "Avant-hier"
    : offset === -1 ? "Hier"
    : offset === 0 ? "Aujourd'hui"
    : offset === 1 ? "Demain"
    : offset === 2 ? "Après-demain"
    : JOURS[date.getDay()][0].toUpperCase() + JOURS[date.getDay()].slice(1)
  const extras =
    offset < 0
      ? `${gust >= 40 ? `, vent jusqu'à ${gust} km/h` : ""}`
      : `${rain >= 30 ? `, ${rain} % de risque de pluie` : ""}${gust >= 40 ? `, vent jusqu'à ${gust} km/h` : ""}`

  const now = data.current
  const temp = Math.round(now.temperature_2m)
  const wind = Math.round(now.wind_speed_10m)
  const condition = desc(now.weather_code)

  const speech =
    offset === 0
      ? `${condition} ${at}, monsieur, ${temp} degrés avec ${wind} kilomètres-heure de vent. Aujourd'hui entre ${min} et ${max} degrés${extras}.`
      : `${label} ${at}, monsieur : ${desc(d.weather_code[i]).toLowerCase()}, entre ${min} et ${max} degrés${extras}.`

  const hourIdx = data.hourly.time.findIndex((t) => new Date(t) >= new Date())
  const hours = data.hourly.time.slice(hourIdx, hourIdx + 6).map((t, k) => [
    new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
    `${Math.round(data.hourly.temperature_2m[hourIdx + k])} C`
  ])

  const days = d.time.slice(PAST).map((t, j) => {
    const k = j + PAST
    const [yy, mm, dy] = t.split("-").map(Number)
    return [
      JOUR_FR[new Date(yy, mm - 1, dy).getDay()],
      desc(d.weather_code[k]),
      `${Math.round(d.temperature_2m_min[k])} / ${Math.round(d.temperature_2m_max[k])} C`,
      `${d.precipitation_probability_max[k] ?? 0} %`
    ]
  })

  return {
    speech,
    panel: {
      title: "METEO",
      subtitle: `${where.name.toUpperCase()} - ${label.toUpperCase()}`,
      blocks: [
        {
          type: "stats",
          items:
            offset === 0
              ? [
                  { label: "maintenant", value: `${temp} C`, accent: true },
                  { label: "min / max", value: `${min} / ${max} C` },
                  { label: "vent", value: `${wind} km/h` },
                  { label: "conditions", value: condition }
                ]
              : [
                  { label: label.toLowerCase(), value: `${min} / ${max} C`, accent: true },
                  { label: "conditions", value: desc(d.weather_code[i]) },
                  { label: "pluie", value: `${rain} %` },
                  { label: "vent max", value: `${gust} km/h` }
                ]
        },
        ...(offset === 0 ? [{ type: "table" as const, head: ["HEURE", "TEMP"], rows: hours }] : []),
        { type: "table", head: ["JOUR", "CONDITIONS", "MIN / MAX", "PLUIE"], rows: days }
      ]
    }
  }
}

const METEO =
  fr(/\b(?:m[ée]t[ée]o|quel(?:le)?s?\s+temps|temps\s+(?:qu['’]il\s+(?:fait|fera|va\s+faire)|fait[-\s]il|fera[-\s]t[-\s]il|dehors|demain|aujourd)|pluie|pleut|pleuvoir|pleuvra|neige(?:r|ra)?|temp[ée]ratures?|pr[ée]visions?|parapluie|(?:fait|fera)[-\s](?:t[-\s])?il\s+(?:chaud|froid|beau|bon)|il\s+(?:fait|fera|va\s+faire|a\s+fait|faisait)\s+(?:beau|chaud|froid|bon|moche|quel\s+temps))\b/i)

export function isWeather(text: string): boolean {
  return METEO.test(text)
}

const TIME_WORDS =
  fr(/\b(?:avant[-\s]hier|hier|apr[èe]s[-\s]demain|demain|aujourd['’]hui|ce\s+(?:soir|matin|midi|week-?end)|cette\s+(?:semaine|nuit|apr[èe]s[-\s]midi|journ[ée]e)|cet\s+apr[èe]s[-\s]midi|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?:\s+prochain)?|en\s+ce\s+moment|maintenant|actuellement|l[àa][-\s]bas)\b/gi)

/** Jour vise : 0 = aujourd'hui, 1 = demain... jusqu'a 6. */
function dayOffset(text: string): number {
  if (/avant[-\s]hier/i.test(text)) return -2
  if (/\bhier\b/i.test(text)) return -1
  if (/apr[èe]s[-\s]demain/i.test(text)) return 2
  if (/\bdemain\b/i.test(text)) return 1
  const match = /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i.exec(text)
  if (match) return (JOURS.indexOf(match[1].toLowerCase()) - new Date().getDay() + 7) % 7
  return 0
}

/** Lieu demande, s'il y en a un (« a l'ile de Re », « en Bretagne », « pour Lyon »). */
function placeOf(text: string): string | null {
  const clean = text.replace(/[?.!]+$/, "").replace(TIME_WORDS, " ").replace(/\s+/g, " ").trim()
  const match = /^.*?\s(?:à|(?<!\b(?:il|y|on|elle|ça)\s)a|au|aux|en|sur|pour|vers|dans)\s+(.+)$/i.exec(" " + clean)
  if (!match) return null
  const place = match[1]
    .replace(/^(?:(?:à|a|au|aux|en|sur|pour|vers|dans)\s+)+/i, "")
    .replace(/^(?:la\s+)?ville\s+(?:de\s+|d['’]\s*)/i, "")
    .replace(/\s+(?:monsieur|stp|s'il\s+te\s+pla[iî]t|s'il\s+vous\s+pla[iî]t)$/i, "")
    .trim()
  if (!place || place.split(/\s+/).length > 6) return null
  if (/^(?:ce|cette|cet|ici|chez\s+moi|la\s+maison|maison|dehors|le\s+coin|moyenne|degr[ée]s?)\b/i.test(place)) return null
  return place
}

export type WeatherRequest = { place: string | null; day: number }

export function parseWeather(text: string): WeatherRequest | null {
  if (!isWeather(text)) return null
  return { place: placeOf(text), day: dayOffset(text) }
}
