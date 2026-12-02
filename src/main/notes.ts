import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Notes de mise a jour, version par version : ce que monsieur retrouve dans
 * les reglages de l'appli (partie Nouveautes) et avec la commande
 * « nouveautes ».
 *
 * Elles vivent dans le depot (android/notes.json) et sont relues a chaque
 * demande : une note ecrite est visible tout de suite, sans recompiler. La
 * compilation de l'appli (android/build.ps1) donne son numero a l'entree en
 * preparation et depose une copie a cote de l'APK, pour le coeur sans depot.
 */
export type ReleaseNote = { name?: string; code?: number; date?: string; items: string[] }

const COPY = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "android", "notes.json")
let source: string | null = null

/** Fichier du depot, quand JARVIS tourne depuis ses sources. */
export function setNotesSource(path: string | null): void {
  source = path
}

async function read(path: string): Promise<ReleaseNote[] | null> {
  try {
    const parsed = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, "")) as unknown
    if (!Array.isArray(parsed)) return null
    const clean = (text: unknown) => String(text ?? "").replace(/\s*\u2014\s*/g, ", ").trim()
    return parsed
      .map((raw) => {
        const entry = (raw ?? {}) as Record<string, unknown>
        const items = (Array.isArray(entry.items) ? entry.items : []).map(clean).filter(Boolean).slice(0, 20)
        const note: ReleaseNote = { items }
        if (typeof entry.name === "string" && entry.name) note.name = entry.name
        if (typeof entry.code === "number") note.code = entry.code
        if (typeof entry.date === "string" && entry.date) note.date = entry.date
        return note
      })
      .filter((note) => note.items.length)
      .slice(0, 60)
  } catch {
    return null
  }
}

/** Les notes, de la plus recente a la plus ancienne ; l'entree sans nom est la version en preparation. */
export async function releaseNotes(): Promise<ReleaseNote[]> {
  return (source ? await read(source) : null) ?? (await read(COPY)) ?? []
}
