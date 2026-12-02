import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Doit etre importe en tout premier : les modules de JARVIS lisent leurs
 * dossiers de donnees (%LOCALAPPDATA%, %APPDATA%) des leur chargement. Sur le
 * serveur (Linux), on les fait pointer vers le dossier de donnees du coeur.
 */
export const DATA = process.env.JARVIS_DATA ?? (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? homedir(), "JarvisCore") : join(homedir(), ".jarvis"))

if (process.platform !== "win32" || process.env.JARVIS_DATA) {
  process.env.LOCALAPPDATA = join(DATA, "local")
  process.env.APPDATA = join(DATA, "roaming")
}
mkdirSync(join(process.env.LOCALAPPDATA!, "Jarvis"), { recursive: true })
mkdirSync(join(process.env.APPDATA!, "jarvis"), { recursive: true })
