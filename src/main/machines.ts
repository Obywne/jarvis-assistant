import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { remoteScreenshot, remoteStatus } from "./remote"
import { captureScreen } from "./vision"

/**
 * Les ordinateurs que JARVIS pilote. Par defaut : ce PC (celui ou tourne
 * JARVIS) et le PC fixe (agent JARVIS). Pour en ajouter un plus tard, il
 * suffit de le declarer dans %LOCALAPPDATA%\Jarvis\machines.json :
 *   [{ "id": "salon", "name": "PC du salon", "aliases": ["salon"], "kind": "agent" }]
 */
export type Machine = {
  id: string
  name: string
  aliases: string[]
  /** local = ce PC ; agent = PC distant pilote par l'agent JARVIS. */
  kind: "local" | "agent"
}

const DEFAULTS: Machine[] = [
  { id: "jarvis", name: "PC JARVIS", aliases: ["pc jarvis", "ce pc", "pc principal", "pc du bureau", "l'ordinateur"], kind: "local" },
  { id: "fix", name: "PC fixe", aliases: ["fix", "pc fixe", "le fixe", "pc de jeu", "gaming"], kind: "agent" }
]

const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "machines.json")

export async function machines(): Promise<Machine[]> {
  try {
    const extra = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, "")) as Machine[]
    const merged = [...DEFAULTS]
    for (const m of Array.isArray(extra) ? extra : []) {
      if (!m?.id || !m?.name) continue
      const at = merged.findIndex((x) => x.id === m.id)
      const clean: Machine = { id: String(m.id), name: String(m.name), aliases: Array.isArray(m.aliases) ? m.aliases.map(String) : [], kind: m.kind === "local" ? "local" : "agent" }
      if (at >= 0) merged[at] = clean
      else merged.push(clean)
    }
    return merged
  } catch {
    return DEFAULTS
  }
}

const statusCache = new Map<string, { at: number; online: boolean }>()

/** En ligne ? (ce PC toujours ; le PC fixe via son agent, garde 20 s en cache). */
export async function machineOnline(m: Machine): Promise<boolean> {
  if (m.kind === "local") return true
  const cached = statusCache.get(m.id)
  if (cached && Date.now() - cached.at < 20_000) return cached.online
  // Seul le PC fixe a un agent connu aujourd'hui ; les autres seront branches a leur ajout.
  const online = m.id === "fix" ? Boolean(await remoteStatus().catch(() => null)) : false
  statusCache.set(m.id, { at: Date.now(), online })
  return online
}

/** Capture d'ecran JPEG d'une machine (null si injoignable). */
export async function machineShot(id: string): Promise<Buffer | null> {
  const m = (await machines()).find((x) => x.id === id)
  if (!m) return null
  if (m.kind === "local") return Buffer.from(await captureScreen(), "base64")
  if (m.id === "fix") return remoteScreenshot().catch(() => null)
  return null
}
