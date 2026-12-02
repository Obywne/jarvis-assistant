import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Temps de trajet en voiture entre le domicile de monsieur et l'adresse d'un
 * rendez-vous. Geocodage OpenStreetMap (Nominatim), itineraire OSRM. Sans
 * trafic en temps reel : on ajoute une marge.
 */
const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const HOME_FILE = join(DIR, "home.json")
const UA = { "user-agent": "JARVIS-assistant/1.0 (usage personnel)" }

type Point = { lat: number; lon: number; label: string }

const geocache = new Map<string, Point | null>()
let lastGeocode = 0

/** Nominatim limite a une requete par seconde. */
async function nominatim(query: string): Promise<Point | null> {
  const wait = lastGeocode + 1100 - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastGeocode = Date.now()
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr,be,ch,es&q=${encodeURIComponent(query)}`, {
    headers: UA,
    signal: AbortSignal.timeout(10_000)
  })
  if (!res.ok) return null
  const list = (await res.json()) as { lat: string; lon: string; display_name: string }[]
  return list[0] ? { lat: Number(list[0].lat), lon: Number(list[0].lon), label: list[0].display_name } : null
}

/** Adresse complete, puis « code postal ville », puis la ville seule. */
export async function geocodeAddress(address: string): Promise<Point | null> {
  const key = address.trim().toLowerCase()
  if (geocache.has(key)) return geocache.get(key) ?? null
  const attempts = [address]
  const postal = /\b(\d{5})\s+([^,\n]+)/.exec(address)
  if (postal) attempts.push(`${postal[1]} ${postal[2]}`, postal[2])
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean)
  if (parts.length > 1) attempts.push(parts[parts.length - 1])
  let found: Point | null = null
  for (const attempt of [...new Set(attempts)]) {
    found = await nominatim(attempt).catch(() => null)
    if (found) break
  }
  geocache.set(key, found)
  return found
}

type Home = { address: string; lat: number; lon: number }

export async function getHome(): Promise<Home | null> {
  try {
    const parsed = JSON.parse((await readFile(HOME_FILE, "utf8")).replace(/^﻿/, ""))
    if (typeof parsed?.lat === "number" && typeof parsed?.lon === "number") return parsed as Home
  } catch {
    /* pas encore d'adresse */
  }
  return null
}

export async function setHome(address: string): Promise<string> {
  const point = await geocodeAddress(address)
  if (!point) return `Je ne trouve pas l'adresse « ${address} », monsieur.`
  await mkdir(DIR, { recursive: true })
  await writeFile(HOME_FILE, JSON.stringify({ address, lat: point.lat, lon: point.lon }, null, 2), "utf8")
  return `C'est note, monsieur : je calculerai vos trajets depuis ${point.label.split(",").slice(0, 3).join(",")}.`
}

export type Trip = { minutes: number; km: number }

const routeCache = new Map<string, Trip | null>()

/** Duree en voiture depuis le domicile, marge comprise (null si inconnue). */
export async function tripTo(address: string): Promise<Trip | null> {
  const home = await getHome()
  if (!home) return null
  const key = `${home.lat},${home.lon}>${address.toLowerCase()}`
  if (routeCache.has(key)) return routeCache.get(key) ?? null
  const dest = await geocodeAddress(address)
  if (!dest) {
    routeCache.set(key, null)
    return null
  }
  try {
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${home.lon},${home.lat};${dest.lon},${dest.lat}?overview=false`,
      { headers: UA, signal: AbortSignal.timeout(10_000) }
    )
    const data = (await res.json()) as { routes?: { duration: number; distance: number }[] }
    const route = data.routes?.[0]
    // OSRM ignore les bouchons : +15 % sur la duree.
    const trip = route ? { minutes: Math.round((route.duration / 60) * 1.15), km: Math.round(route.distance / 1000) } : null
    routeCache.set(key, trip)
    return trip
  } catch {
    return null
  }
}

/** Marge de securite avant l'heure du rendez-vous (se garer, arriver en avance). */
export const ARRIVAL_MARGIN_MIN = 10

export const HOME_PATTERN = /^(?:mon\s+adresse\s+(?:est|c['’]est)|j['’]habite(?:\s+au|\s+à|\s+a|\s+en)?|je\s+vis\s+(?:au|à|a))\s+(.{6,})$/i
