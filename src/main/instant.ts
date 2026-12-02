import { existsSync } from "node:fs"
import { statfs } from "node:fs/promises"
import { connect } from "node:net"
import { cpus, freemem, networkInterfaces, totalmem, uptime } from "node:os"
import type { PanelData } from "../shared/panel"
import { fr } from "./fr"

/**
 * Réponses instantanées, sans passer par le modèle.
 *
 * Mesuré sur cette machine : une demande ordinaire coûte 3 s de plancher
 * (harnais + modèle) plus 4 s par commande PowerShell lancée. Les questions
 * les plus fréquentes portent pourtant sur des informations que le processus
 * principal connaît déjà. On y répond donc ici, en quelques millisecondes,
 * avec la projection qui va avec.
 *
 * Volontairement restreint à ce qui est lisible sans lancer de processus :
 * tout le reste part à Claude, qui garde la main.
 */
export type Instant = { speech: string; panel: PanelData }

const pct = (value: number) => Math.round(value * 100)
const go = (bytes: number) => (bytes / 1024 ** 3).toFixed(1).replace(".", ",")

/** Formate une durée en langage courant. */
function human(seconds: number): string {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d} jour${d > 1 ? "s" : ""} et ${h} heure${h > 1 ? "s" : ""}`
  if (h > 0) return `${h} heure${h > 1 ? "s" : ""} et ${m} minute${m > 1 ? "s" : ""}`
  return `${m} minute${m > 1 ? "s" : ""}`
}

const DISK = fr(/\b(?:disque?s?|stockage|espace|ssd|disque\s+dur)\b/i)
const NET = fr(/\b(?:r[ée]seau|internet|connexion|wifi|ip\b|connect[ée])\b/i)
const BATT = fr(/\b(?:batterie|charge\s+restante|autonomie)\b/i)
const RAM = fr(/\b(?:m[ée]moire(?:\s+vive)?|ram)\b/i)
const CPU = fr(/\b(?:processeur|cpu|charge)\b/i)
const TIME = fr(/\b(?:quelle?\s+heure|il\s+est\s+quelle?\s+heure|l['’]heure|quel\s+jour|la\s+date)\b/i)
const UP = fr(/\b(?:allum[ée]|d[ée]marr[ée]|uptime|depuis\s+quand)\b/i)
const ASK = fr(/\b(?:combien|quel|quelle|donne|dis|affiche|montre|c['’]est quoi|état|etat|reste)\b/i)

/** État de la batterie, relevé par l'interface (API Chromium, instantanée). */
export type Battery = { level: number; charging: boolean } | null

/**
 * Disques locaux, lus sans lancer de processus. `statfs` répond en quelques
 * millisecondes, là où `Get-PSDrive` via PowerShell coûte quatre secondes.
 */
async function disks(): Promise<{ letter: string; total: number; free: number }[]> {
  const letters = "CDEFGHIJKLMNOPQRSTUVWXYZ".split("")
  const found = await Promise.all(
    letters.map(async (letter) => {
      const root = `${letter}:\\`
      if (!existsSync(root)) return null
      try {
        const fs = await statfs(root)
        const total = fs.blocks * fs.bsize
        if (!total) return null
        return { letter, total, free: fs.bavail * fs.bsize }
      } catch {
        return null
      }
    })
  )
  return found.filter((d): d is { letter: string; total: number; free: number } => d !== null)
}

/** Teste l'accès à Internet par une connexion TCP brève (sans ping). */
function online(timeout = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "1.1.1.1", port: 443 })
    const finish = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeout)
    socket.once("connect", () => finish(true))
    socket.once("timeout", () => finish(false))
    socket.once("error", () => finish(false))
  })
}

export async function instantAnswer(text: string, cpuLoad: number, battery: Battery): Promise<Instant | null> {
  const q = text.trim()
  // Sans marque d'interrogation ni verbe de demande, on ne devine rien.
  if (!ASK.test(q) && !/\?\s*$/.test(q)) return null

  // Une question longue, ou qui mêle plusieurs sujets, n'est plus une simple
  // lecture de chiffre : elle part au modèle, seul capable d'y répondre en
  // tenant compte de chaque mot.
  if (q.split(/\s+/).length > 18) return null
  if (/\b(?:optimis|am[ée]lior|r[ée]par|nettoie|acc[ée]l[ée]r|pourquoi|comment|explique|conseille|compare|augmente|lib[ée]re|change)\w*/i.test(q)) return null
  const topics = [DISK, NET, BATT, RAM, CPU, TIME, UP].filter((topic) => topic.test(q)).length
  if (topics >= 2) return null

  if (BATT.test(q)) {
    if (!battery) return null
    const level = Math.round(battery.level * 100)
    return {
      speech: battery.charging
        ? `Batterie à ${level} pour cent, monsieur, en charge.`
        : `Batterie à ${level} pour cent, monsieur, sur l'accumulateur.`,
      panel: {
        title: "BATTERIE",
        subtitle: battery.charging ? "En charge" : "Sur accumulateur",
        blocks: [
          { type: "meter", label: "CHARGE", value: level },
          {
            type: "stats",
            items: [
              { label: "niveau", value: `${level} %`, accent: true },
              { label: "état", value: battery.charging ? "EN CHARGE" : "DÉCHARGE" }
            ]
          }
        ]
      }
    }
  }

  if (DISK.test(q)) {
    const list = await disks()
    if (!list.length) return null
    const main = list[0]
    const usedMain = main.total - main.free
    return {
      speech: `Disque ${main.letter} : ${go(main.free)} gigaoctets libres sur ${go(main.total)}, monsieur, soit ${pct(usedMain / main.total)} pour cent occupés.`,
      panel: {
        title: "ÉTAT DES DISQUES",
        subtitle: "Relevé instantané",
        blocks: [
          {
            type: "table",
            head: ["VOLUME", "TOTAL", "UTILISÉ", "LIBRE", "OCCUPATION"],
            rows: list.map((d) => [
              `${d.letter}:`,
              `${go(d.total)} Go`,
              `${go(d.total - d.free)} Go`,
              `${go(d.free)} Go`,
              `${pct((d.total - d.free) / d.total)} %`
            ])
          },
          { type: "meter", label: `VOLUME ${main.letter}:`, value: pct(usedMain / main.total) }
        ]
      }
    }
  }

  if (NET.test(q)) {
    const reachable = await online()
    const addresses = Object.entries(networkInterfaces())
      .flatMap(([name, list]) =>
        (list ?? [])
          .filter((n) => n.family === "IPv4" && !n.internal)
          .map((n) => ({ key: name.slice(0, 22).toUpperCase(), value: n.address }))
      )
      .slice(0, 5)

    return {
      speech: reachable
        ? `La liaison est établie, monsieur${addresses[0] ? `, adresse locale ${addresses[0].value}` : ""}.`
        : "Aucune liaison vers l'extérieur, monsieur.",
      panel: {
        title: "RÉSEAU",
        subtitle: reachable ? "Liaison établie" : "Hors ligne",
        blocks: [
          {
            type: "stats",
            items: [
              { label: "internet", value: reachable ? "ACTIF" : "COUPÉ", accent: reachable },
              { label: "interfaces", value: String(addresses.length) }
            ]
          },
          ...(addresses.length ? [{ type: "fields" as const, items: addresses }] : [])
        ]
      }
    }
  }

  const total = totalmem()
  const free = freemem()
  const used = total - free

  if (RAM.test(q)) {
    const share = used / total
    return {
      speech: `Mémoire vive à ${pct(share)} pour cent, monsieur : ${go(used)} gigaoctets utilisés sur ${go(total)}, ${go(free)} de libres.`,
      panel: {
        title: "MÉMOIRE VIVE",
        subtitle: "Relevé instantané",
        blocks: [
          {
            type: "stats",
            items: [
              { label: "totale", value: `${go(total)} Go` },
              { label: "utilisée", value: `${go(used)} Go`, accent: true },
              { label: "libre", value: `${go(free)} Go` }
            ]
          },
          { type: "meter", label: "OCCUPATION", value: pct(share) }
        ]
      }
    }
  }

  if (CPU.test(q)) {
    const cores = cpus()
    return {
      speech: `Processeur à ${pct(cpuLoad)} pour cent, monsieur, sur ${cores.length} cœurs.`,
      panel: {
        title: "PROCESSEUR",
        subtitle: cores[0]?.model?.trim() ?? "Relevé instantané",
        blocks: [
          { type: "meter", label: "CHARGE", value: pct(cpuLoad) },
          {
            type: "fields",
            items: [
              { key: "CŒURS", value: String(cores.length) },
              { key: "FRÉQUENCE", value: `${cores[0]?.speed ?? "?"} MHz` }
            ]
          }
        ]
      }
    }
  }

  if (TIME.test(q)) {
    const now = new Date()
    const date = now.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    })
    const hour = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    return {
      speech: `Il est ${hour.replace(":", " heure ")}, monsieur, nous sommes le ${date}.`,
      panel: {
        title: "HORLOGE",
        blocks: [
          { type: "stats", items: [{ label: "heure locale", value: hour, accent: true }] },
          { type: "text", text: date.charAt(0).toUpperCase() + date.slice(1) }
        ]
      }
    }
  }

  if (UP.test(q)) {
    const up = uptime()
    return {
      speech: `La machine fonctionne depuis ${human(up)}, monsieur.`,
      panel: {
        title: "DISPONIBILITÉ",
        blocks: [
          { type: "stats", items: [{ label: "en marche depuis", value: human(up), accent: true }] },
          {
            type: "fields",
            items: [{ key: "DÉMARRAGE", value: new Date(Date.now() - up * 1000).toLocaleString("fr-FR") }]
          }
        ]
      }
    }
  }

  return null
}
