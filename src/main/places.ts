import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Lieux de monsieur, par leur nom : « Mamie », « la salle de sport », « chez
 * Paul ». « Jarvis, aller chez Mamie » lance alors l'itinéraire tout de
 * suite, sur le téléphone, sans le cerveau : le téléphone reçoit la liste à
 * chaque liaison et la garde.
 *
 * L'adresse est cherchée une fois, à l'enregistrement, dans la base d'adresses
 * nationale (api-adresse.data.gouv.fr, sans clé) : le navigateur reçoit des
 * coordonnées et part sans demander de choisir parmi des résultats. Si elle
 * n'y est pas, l'adresse est gardée telle quelle et le navigateur la cherche.
 *
 * « Maison » et « travail » n'ont pas besoin d'être ici : ce sont les deux
 * adresses enregistrées dans Waze.
 */
export type Place = {
  name: string
  /** Autres façons de le dire (« la mamie », « chez mamie » se déduisent du nom). */
  says?: string[]
  address: string
  lat?: number
  lon?: number
  /** Lieu déjà enregistré dans Waze sous ce nom : Waze le retrouve lui-même, JARVIS n'a pas besoin de son adresse. */
  waze?: boolean
}

const DIR = process.env.JARVIS_DATA || join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const FILE = join(DIR, "places.json")

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

/** Le nom tel qu'il se compare : sans accents, sans article ni « chez ». */
export function placeKey(name: string): string {
  return plain(name).replace(/^(?:chez|a|au|aux|vers)\s+/, "").replace(/^(?:le|la|les|l|mon|ma|mes)\s+/, "")
}

export async function places(): Promise<Place[]> {
  try {
    const parsed = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
    return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p.name === "string" && typeof p.address === "string") : []
  } catch {
    return []
  }
}

async function save(list: Place[]): Promise<void> {
  await mkdir(DIR, { recursive: true })
  await writeFile(FILE, JSON.stringify(list, null, 2), "utf8")
}

/** Coordonnées d'une adresse française, ou null si la base ne la trouve pas avec assez d'assurance. */
export async function locate(address: string): Promise<{ lat: number; lon: number; label: string } | null> {
  try {
    const res = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(address.slice(0, 200))}&limit=1`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const hit = ((await res.json()) as { features?: { geometry?: { coordinates?: number[] }; properties?: { label?: string; score?: number } }[] }).features?.[0]
    const [lon, lat] = hit?.geometry?.coordinates ?? []
    if (typeof lat !== "number" || typeof lon !== "number" || (hit?.properties?.score ?? 0) < 0.5) return null
    return { lat, lon, label: hit?.properties?.label ?? address }
  } catch {
    return null
  }
}

/** Enregistre un lieu (ou le remplace s'il porte déjà ce nom). Renvoie ce qui a été retenu. */
export async function addPlace(name: string, address: string, says: string[] = [], inWaze = false): Promise<Place & { found: string | null }> {
  const clean = name.trim().slice(0, 60)
  // Lieu de Waze : c'est son nom que Waze cherche, parmi les lieux que monsieur y a enregistrés. Rien n'est localisé ici.
  const where = inWaze ? clean : address.trim().slice(0, 200)
  const spot = inWaze ? null : await locate(where)
  const place: Place = {
    name: clean,
    address: where,
    ...(says.length ? { says: says.map((s) => s.trim()).filter(Boolean).slice(0, 6) } : {}),
    ...(spot ? { lat: spot.lat, lon: spot.lon } : {}),
    ...(inWaze ? { waze: true } : {})
  }
  const list = (await places()).filter((p) => placeKey(p.name) !== placeKey(clean))
  await save([...list, place])
  return { ...place, found: spot?.label ?? null }
}

export async function removePlace(name: string): Promise<Place | null> {
  const list = await places()
  const key = placeKey(name)
  const found = list.find((p) => placeKey(p.name) === key || (p.says ?? []).some((s) => placeKey(s) === key))
  if (!found) return null
  await save(list.filter((p) => p !== found))
  return found
}

/** La liste telle que le téléphone la reçoit : le nom, ses variantes, et où aller (coordonnées si elles sont connues). */
export async function placesForPhone(): Promise<{ name: string; says: string[]; to: string }[]> {
  return (await places()).map((p) => ({
    name: p.name,
    says: [...new Set([placeKey(p.name), ...(p.says ?? []).map(placeKey)])].filter(Boolean),
    to: typeof p.lat === "number" && typeof p.lon === "number" ? `ll:${p.lat.toFixed(6)},${p.lon.toFixed(6)}` : p.address
  }))
}

/** La liste en clair, pour le cerveau. */
export async function placesText(): Promise<string> {
  const list = await places()
  if (!list.length) return "Aucun lieu enregistré (maison et travail sont ceux de Waze)."
  return list
    .map((p) => (p.waze ? `${p.name} : lieu enregistré dans Waze, retrouvé par son nom` : `${p.name} : ${p.address}${typeof p.lat === "number" ? "" : " (adresse non localisée, le navigateur la cherchera)"}`))
    .join("\n")
}
