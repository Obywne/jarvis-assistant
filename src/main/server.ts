import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { readFile, readdir } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { downloadedExe } from "./brain"

/**
 * Tous les CLI OpenCode disponibles, du plus specifique au plus general :
 * celui que JARVIS a telecharge lui-meme (produit), puis l'app OpenCode desktop
 * (versions les plus recentes d'abord).
 */
async function allExes(): Promise<string[]> {
  const list: string[] = []
  const mine = await downloadedExe().catch(() => null)
  if (mine) list.push(mine)
  const root = join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "ai.opencode.desktop", "cli")
  try {
    const versions = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const version of versions) {
      const exe = join(root, version, "opencode-cli.exe")
      if (existsSync(exe)) list.push(exe)
    }
  } catch {
    /* pas d'app desktop */
  }
  return list
}

export type Endpoint = { base: string; auth: string }

const SERVICE_FILE = join(homedir(), ".config", "opencode", "service.json")

function basic(password: string): string {
  return "Basic " + Buffer.from(`opencode:${password}`).toString("base64")
}

async function readPassword(): Promise<string | null> {
  try {
    const raw = await readFile(SERVICE_FILE, "utf8")
    const parsed = JSON.parse(raw)
    return typeof parsed?.password === "string" ? parsed.password : null
  } catch {
    return null
  }
}

function powershell(script: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 20_000 },
      (error, stdout) => resolve(error ? "" : stdout)
    )
  })
}

/**
 * Chemin rapide et fiable : `opencode-cli service status` affiche l'URL du
 * serveur en cours. Bien plus rapide que Get-NetTCPConnection sur ce PC.
 */
async function cliUrl(): Promise<string | null> {
  for (const exe of await allExes()) {
    const run = (args: string[], timeout: number) =>
      new Promise<string>((resolve) => {
        execFile(exe, args, { windowsHide: true, timeout }, (error, stdout) => resolve(error ? "" : stdout))
      })

    // `status` si le service tourne déjà ; sinon `start` le lance (idempotent)
    // pour que JARVIS démarre seul depuis le raccourci, sans ouvrir OpenCode.
    for (const [args, timeout] of [[["service", "status"], 10_000], [["service", "start"], 45_000]] as const) {
      const match = (await run([...args], timeout)).match(/https?:\/\/127\.0\.0\.1:\d+/)
      if (match) return match[0]
    }
  }
  return null
}

/** Programme en ligne de commande du cerveau (telecharge, ou desktop), ou null. */
async function cliExe(): Promise<string | null> {
  return (await allExes())[0] ?? null
}

/**
 * Declare aupres du cerveau le serveur MCP de JARVIS (ses commandes en appel
 * direct, sans shell), s'il ne l'est pas deja. Sans effet quand il est en
 * place, ni sur une machine ou le cerveau n'est pas installe.
 */
export async function ensureMcp(script: string): Promise<"deja" | "ajoute" | "absent"> {
  try {
    const raw = await readFile(join(homedir(), ".config", "opencode", "opencode.json"), "utf8").catch(() => "{}")
    const current = JSON.parse(raw)?.mcp?.servers?.jarvis?.command
    // Le serveur MCP tourne avec le moteur de JARVIS lui-meme (Electron en mode
    // Node) : aucun Node a installer sur la machine. Sous Node seul (coeur du
    // serveur), process.execPath est deja node et la variable est sans effet.
    const runtime = process.execPath
    if (Array.isArray(current) && current[0] === runtime && current[1] === script) return "deja"
    const exe = await cliExe()
    if (!exe) return "absent"
    const run = (args: string[]) =>
      new Promise<boolean>((resolve) => {
        execFile(exe, args, { windowsHide: true, timeout: 30_000, cwd: homedir() }, (error) => resolve(!error))
      })
    if (!(await run(["mcp", "add", "jarvis", "--global", "--env", "ELECTRON_RUN_AS_NODE=1", "--", runtime, script]))) return "absent"
    await run(["reload"])
    return "ajoute"
  } catch {
    return "absent"
  }
}

async function windowsPorts(): Promise<number[]> {
  const script = [
    "$names = @('opencode-cli','OpenCode','opencode')",
    "$p = Get-Process -Name $names -ErrorAction SilentlyContinue",
    "if (-not $p) { exit 0 }",
    "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |",
    "  Where-Object { $_.OwningProcess -in $p.Id } |",
    "  Select-Object -ExpandProperty LocalPort -Unique"
  ].join("\n")

  const out = await powershell(script)
  return out
    .split(/\r?\n/)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536)
}

async function probe(base: string, password: string): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/info`, {
      headers: { authorization: basic(password) },
      signal: AbortSignal.timeout(1800)
    })
    if (!res.ok) return false
    const info = (await res.json()) as { version?: string }
    return typeof info?.version === "string"
  } catch {
    return false
  }
}

async function discoverEndpoint(): Promise<Endpoint> {
  const password = await readPassword()
  if (!password) {
    throw new Error(
      "Le cerveau de JARVIS n'a pas pu démarrer. Vérifiez la connexion internet puis relancez JARVIS."
    )
  }

  const override = process.env.JARVIS_OPENCODE_URL ?? process.env.OPENCODE_URL
  const candidates: string[] = []

  if (override) candidates.push(override.replace(/\/+$/, ""))

  const direct = await cliUrl()
  if (direct) candidates.push(direct)

  const ports = process.platform === "win32" ? await windowsPorts() : []
  for (const port of ports) candidates.push(`http://127.0.0.1:${port}`)
  for (const port of [4096, 4097]) candidates.push(`http://127.0.0.1:${port}`)

  const unique = [...new Set(candidates)]
  // Le service fraîchement lancé peut mettre quelques secondes à répondre.
  for (let attempt = 0; attempt < 10; attempt++) {
    for (const base of unique) {
      if (await probe(base, password)) return { base, auth: basic(password) }
    }
    await new Promise((r) => setTimeout(r, 1500))
  }

  throw new Error(
    "Le cerveau de JARVIS ne répond pas. Relancez JARVIS ; si cela persiste, redémarrez le PC."
  )
}

let cached: Endpoint | null = null

export async function endpoint(): Promise<Endpoint> {
  if (cached) return cached
  cached = await discoverEndpoint()
  return cached
}

export async function api<T = any>(
  ep: Endpoint,
  method: "GET" | "POST" | "DELETE" | "PATCH",
  path: string,
  body?: unknown
): Promise<T> {
  const res = await fetch(`${ep.base}${path}`, {
    method,
    headers: {
      authorization: ep.auth,
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  })

  const text = await res.text()
  let parsed: any = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = { raw: text }
  }

  if (!res.ok) {
    const message = parsed?.message ?? parsed?.error ?? `HTTP ${res.status}`
    throw new Error(`${method} ${path} → ${message}`)
  }
  return parsed as T
}

/**
 * Consomme le flux SSE /api/event. Chaque `data:` est un JSON autonome.
 * La promesse se résout quand le flux se termine (ou via le signal).
 */
export async function streamEvents(
  ep: Endpoint,
  onEvent: (event: any) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch(`${ep.base}/api/event`, {
    headers: { authorization: ep.auth, accept: "text/event-stream" },
    signal
  })

  if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`)

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  while (!signal.aborted) {
    const { value, done } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ""

    for (const line of lines) {
      if (!line.startsWith("data:")) continue
      const payload = line.slice(5).trim()
      if (!payload) continue
      try {
        onEvent(JSON.parse(payload))
      } catch {
        /* ignore */
      }
    }
  }
}
