import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { PanelData } from "../shared/panel"
import { fr } from "./fr"

/** Surveillance de prix : un lien produit, une verification toutes les 3 heures. */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "prices.json")
// JARVIS s'identifie tel qu'il est. Un site qui refuse les robots est respecte.
const UA = { "user-agent": "JARVIS-assistant/1.0 (usage personnel)", "accept-language": "fr-FR,fr;q=0.9" }

export type PriceWatch = { url: string; name: string; first: number; last: number; lowest: number; checked: number }

export const WATCH_PRICE = fr(/\b(?:surveille|suis|guette)\b.*\bprix\b/i)
export const LIST_PRICES = fr(/\b(?:mes\s+)?(?:surveillances?\s+de\s+prix|prix\s+surveill[ée]s)\b/i)
export const STOP_PRICE = fr(/\b(?:arr[eê]te|stoppe|ne\s+surveille\s+plus)\b.*\bprix\b/i)

let watches: PriceWatch[] | null = null

async function load(): Promise<PriceWatch[]> {
  if (watches) return watches
  try {
    watches = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
  } catch {
    watches = []
  }
  return watches!
}

async function save() {
  await mkdir(join(FILE, ".."), { recursive: true })
  await writeFile(FILE, JSON.stringify(watches ?? [], null, 2), "utf8")
}

const toNumber = (raw: string) => {
  const value = Number(raw.replace(/\s| /g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."))
  return Number.isFinite(value) && value > 0 ? value : null
}

/** Prix d'une page produit : schema.org, puis meta, puis motifs courants. */
export async function readPrice(url: string): Promise<{ price: number; name: string }> {
  const res = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(20_000) })
  if (res.status === 403 || res.status === 429 || res.status === 503) throw new Error("ce site refuse les lectures automatiques")
  if (!res.ok) throw new Error(`page inaccessible (${res.status})`)
  const html = await res.text()
  if (/captcha|robot check|api-services-support@amazon/i.test(html) && html.length < 20_000) throw new Error("ce site refuse les lectures automatiques")
  const name = (/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html)?.[1] ?? /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? url)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .trim()
    .slice(0, 90)

  for (const block of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const stack: unknown[] = [JSON.parse(block[1])]
      while (stack.length) {
        const node = stack.pop()
        if (Array.isArray(node)) stack.push(...node)
        else if (node && typeof node === "object") {
          const n = node as Record<string, unknown>
          const offers = n.offers as Record<string, unknown> | Record<string, unknown>[] | undefined
          for (const offer of Array.isArray(offers) ? offers : offers ? [offers] : []) {
            const value = toNumber(String(offer.price ?? offer.lowPrice ?? ""))
            if (value) return { price: value, name }
          }
          stack.push(...Object.values(n).filter((v) => v && typeof v === "object"))
        }
      }
    } catch {
      /* bloc illisible */
    }
  }
  const meta =
    /<meta[^>]+(?:property|itemprop|name)=["'](?:product:price:amount|og:price:amount|price)["'][^>]+content=["']([\d.,\s]+)/i.exec(html)?.[1] ??
    /itemprop=["']price["'][^>]*content=["']([\d.,\s]+)/i.exec(html)?.[1] ??
    /class=["'][^"']*a-offscreen[^"']*["']>\s*([\d\s., ]+)\s*€/i.exec(html)?.[1]
  const value = meta ? toNumber(meta) : null
  if (value) return { price: value, name }
  throw new Error("je ne trouve pas le prix sur cette page")
}

const euros = (v: number) => `${v.toFixed(2).replace(".", ",")} €`

export async function watchPrice(url: string): Promise<string> {
  const list = await load()
  const { price, name } = await readPrice(url)
  const existing = list.find((w) => w.url === url)
  if (existing) return `Je surveille déjà « ${existing.name} », monsieur : ${euros(price)} actuellement.`
  list.push({ url, name, first: price, last: price, lowest: price, checked: Date.now() })
  await save()
  return `Je surveille « ${name} », monsieur : ${euros(price)} aujourd'hui. Je vous préviens dès qu'il baisse.`
}

export async function stopWatching(hint: string): Promise<string> {
  const list = await load()
  const words = hint.toLowerCase().split(/\s+/).filter((w) => w.length > 3)
  const keep = list.filter((w) => !words.some((word) => w.name.toLowerCase().includes(word) || w.url.includes(word)))
  const removed = list.length - keep.length
  watches = removed ? keep : list
  if (removed) await save()
  return removed ? `Surveillance arrêtée pour ${removed} produit${removed > 1 ? "s" : ""}.` : "Je ne trouve pas ce produit dans mes surveillances."
}

export async function pricesPanel(): Promise<{ speech: string; panel: PanelData }> {
  const list = await load()
  return {
    speech: list.length ? `Je surveille ${list.length} prix, monsieur. Le détail est à l'écran.` : "Aucun prix sous surveillance, monsieur.",
    panel: {
      title: "PRIX SURVEILLES",
      subtitle: `${list.length} produit${list.length > 1 ? "s" : ""}`,
      blocks: list.length
        ? [{ type: "table", head: ["PRODUIT", "DEPART", "ACTUEL", "PLUS BAS"], rows: list.map((w) => [w.name.slice(0, 40), euros(w.first), euros(w.last), euros(w.lowest)]) }]
        : [{ type: "text", text: "Dites : « surveille le prix de » suivi d'un lien, ou copiez le lien puis « surveille le prix de ce produit ».", dim: true }]
    }
  }
}

/** Verification periodique : renvoie les baisses constatees. */
export async function checkPrices(): Promise<{ watch: PriceWatch; before: number }[]> {
  const list = await load()
  const drops: { watch: PriceWatch; before: number }[] = []
  for (const watch of list) {
    try {
      const { price } = await readPrice(watch.url)
      const before = watch.last
      watch.last = price
      watch.checked = Date.now()
      if (price < before - 0.009) drops.push({ watch, before })
      watch.lowest = Math.min(watch.lowest, price)
    } catch {
      /* site indisponible : on reessaiera */
    }
  }
  if (list.length) await save()
  return drops
}

export { euros as priceEuros }
