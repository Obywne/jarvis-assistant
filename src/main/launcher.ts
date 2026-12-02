import { existsSync } from "node:fs"
import { readdir } from "node:fs/promises"
import { homedir } from "node:os"
import { join, parse } from "node:path"

/**
 * Lancement d'applications sans passer par le modèle.
 *
 * « Ouvre Chrome » coûtait une dizaine de secondes : aller-retour avec Claude,
 * puis quatre secondes de démarrage de PowerShell. Ici le raccourci est trouvé
 * dans le menu Démarrer et ouvert directement, en quelques dizaines de
 * millisecondes.
 */
export type AppTarget = { name: string; path: string }

const MENUS = [
  join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs"),
  join(process.env.ProgramData ?? "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs")
]

/** Applications que JARVIS rend lui-même : elles ne doivent jamais fuir vers Windows. */
const INTERNAL = /bloc[-\s]?notes?|notepad|explorateur|calculatrice|terminal|moniteur|capacit|projection/i

let cache: AppTarget[] | null = null
let cachedAt = 0

/** Index des raccourcis du menu Démarrer, rafraîchi au plus toutes les 5 minutes. */
async function index(): Promise<AppTarget[]> {
  if (cache && Date.now() - cachedAt < 300_000) return cache

  const found: AppTarget[] = []
  const walk = async (dir: string, depth: number) => {
    if (depth > 4) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, depth + 1)
      else if (/\.(lnk|url)$/i.test(entry.name)) found.push({ name: parse(entry.name).name, path: full })
    }
  }

  for (const menu of MENUS) if (existsSync(menu)) await walk(menu, 0)
  cache = found
  cachedAt = Date.now()
  return found
}

const strip = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

/** Retrouve l'application la plus plausible pour un nom dit à voix haute. */
export async function findApp(query: string): Promise<AppTarget | null> {
  const needle = strip(query)
  if (needle.length < 2) return null

  const list = await index()
  const scored = list
    .map((app) => {
      const name = strip(app.name)
      let score = 0
      if (name === needle) score = 100
      else if (name.startsWith(needle)) score = 80
      else if (name.includes(needle)) score = 60
      else if (needle.includes(name) && name.length > 3) score = 40
      // Un raccourci « Désinstaller … » n'est jamais ce qui est demandé.
      if (/desinstall|uninstall|readme|aide|help|documentation/.test(name)) score -= 70
      return { app, score }
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.app.name.length - b.app.name.length)

  return scored[0]?.app ?? null
}

/** Reconnaît « ouvre / lance / démarre <application> » et isole le nom. */
export function parseLaunch(text: string): string | null {
  const match = /^(?:jarvis[\s,]*)?(?:ouvre|lance|d[ée]marre|ex[ée]cute)\s+(?:moi\s+)?(?:l[ea]\s+|l['’]\s*)?(.+?)\s*[.!?]?$/i.exec(
    text.trim()
  )
  if (!match) return null
  const target = match[1].trim()
  // Les fenêtres internes de JARVIS ont déjà leur propre chemin.
  if (INTERNAL.test(target)) return null
  if (target.length < 2 || target.length > 60) return null
  return target
}
