/**
 * Presse-papiers intelligent : historique des 50 derniers copier-coller.
 *
 * Surveille le clipboard toutes les 2 secondes. Quand le contenu change,
 * il est ajoute a l'historique. Recherche par mot-cle.
 */
import { execFile } from "node:child_process"

export type ClipEntry = {
  text: string
  at: number
}

const MAX_HISTORY = 50
const history: ClipEntry[] = []
let lastContent = ""
let timer: ReturnType<typeof setInterval> | null = null

function readClipboard(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", "Get-Clipboard -Format Text -ErrorAction SilentlyContinue"],
      { timeout: 3000, windowsHide: true, encoding: "utf8" },
      (_error, stdout) => resolve(String(stdout ?? "").trim())
    )
  })
}

function poll() {
  void readClipboard().then((text) => {
    if (!text || text === lastContent) return
    lastContent = text
    history.unshift({ text, at: Date.now() })
    if (history.length > MAX_HISTORY) history.pop()
  })
}

export function startClipboardWatch(): void {
  if (timer) return
  timer = setInterval(poll, 2000)
  poll()
}

export function stopClipboardWatch(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

export function clipHistory(): ClipEntry[] {
  return [...history]
}

export function clipSearch(query: string): ClipEntry[] {
  const q = query.toLowerCase()
  return history.filter((entry) => entry.text.toLowerCase().includes(q))
}

export function clipLast(): ClipEntry | null {
  return history[0] ?? null
}
