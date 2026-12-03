import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { request as httpsRequest } from "node:https"
import { cfg, patchConfig } from "../core/config"
import { endWhenPinned } from "./tls"

/**
 * Controle a distance d'un PC Windows via Tailscale.
 *
 * Trois methodes tentees dans l'ordre :
 * 1. SSH (port 22) - le plus fiable si configure
 * 2. PowerShell Remoting via WinRM (port 5985)
 * 3. PsExec-like via Invoke-Command
 *
 * La configuration est stockee dans le fichier de config JARVIS.
 */

export type RemoteHost = {
  /** Nom ou adresse Tailscale du PC distant. */
  host: string
  /** Nom d'utilisateur Windows sur le PC distant. */
  user: string
  /** Methode : ssh ou winrm (commandes), ou « agent » (PC relie par le connecteur JARVIS seul). */
  method: "ssh" | "winrm" | "agent"
  /** Alias affiche dans JARVIS. */
  alias: string
  /** Adresse materielle de la carte reseau, pour le reveil a distance. */
  mac?: string
  /** Webcam du PC distant, nom DirectShow (pour la sentinelle). */
  camera?: string
  /** Certificat du connecteur, retenu a l'appairage (liaison chiffree). */
  cert?: string
}

/** PC distants lus dans la configuration (aucun par defaut). */
function configuredHosts(): RemoteHost[] {
  return cfg().remoteHosts.map((h) => ({
    host: h.host,
    user: h.user,
    method: h.method ?? "ssh",
    alias: h.alias,
    mac: h.mac,
    camera: h.camera,
    cert: h.cert
  }))
}

let hosts: RemoteHost[] = configuredHosts()

export function getHosts(): RemoteHost[] {
  return hosts
}

export function addHost(host: RemoteHost): void {
  hosts = hosts.filter((h) => h.host !== host.host)
  hosts.push(host)
}

const persistHosts = () =>
  patchConfig({ remoteHosts: hosts.map((h) => ({ host: h.host, user: h.user, method: h.method, alias: h.alias, mac: h.mac, camera: h.camera, cert: h.cert })) })

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Fait de ce PC celui que JARVIS pilote par defaut (capture, lecture, ouverture). Faux s'il est inconnu. */
export function useHost(alias: string): boolean {
  const found = hosts.find((h) => sameName(h.alias, alias))
  if (!found) return false
  hosts = [found, ...hosts.filter((h) => h !== found)]
  persistHosts()
  return true
}

/** Oublie un PC distant. Faux s'il est inconnu. */
export function removeHost(alias: string): boolean {
  const before = hosts.length
  hosts = hosts.filter((h) => !sameName(h.alias, alias))
  if (hosts.length === before) return false
  persistHosts()
  return true
}

/** Message pour ce qui demande SSH sur un PC relie par simple connecteur. */
const CONNECTOR_ONLY =
  "Ce PC est relie par le connecteur JARVIS : je peux y ouvrir une application, voir son ecran, piloter la lecture et lire son etat, mais pas y lancer de commande."

/**
 * Enregistre un PC qui vient de s'appairer comme connecteur (voir pairing.ts) :
 * il devient pilotable par son agent, et il est retenu dans la configuration.
 * Renvoie la cle que son agent devra exiger.
 */
export async function registerConnector(name: string, address: string, cert?: string): Promise<string> {
  const token = await agentToken()
  hosts = hosts.filter((h) => h.host !== address && h.alias.toLowerCase() !== name.toLowerCase())
  // Le dernier PC appaire passe en tete : c'est lui que l'agent vise par defaut.
  hosts.unshift({ host: address, user: "", method: "agent", alias: name, cert })
  patchConfig({ remoteHosts: hosts.map((h) => ({ host: h.host, user: h.user, method: h.method, alias: h.alias, mac: h.mac, camera: h.camera, cert: h.cert })) })
  return token
}

function run(cmd: string, args: string[], timeout = 30_000): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        stdout: String(stdout ?? "").trim(),
        stderr: String(stderr ?? "").trim(),
        code: error ? (error as NodeJS.ErrnoException & { code?: number }).code === undefined ? 1 : Number((error as { code?: number }).code) : 0
      })
    })
    child.stdin?.end()
  })
}

/** Encode une commande PowerShell en base64 UTF-16LE pour -EncodedCommand. */
function encodePS(command: string): string {
  const buf = Buffer.from(command, "utf16le")
  return buf.toString("base64")
}

/**
 * PowerShell non interactif renvoie ses barres de progression et ses erreurs
 * en CLIXML sur stderr. On n'en garde que le texte des erreurs.
 */
function cleanClixml(text: string): string {
  if (!text.includes("#< CLIXML")) return text
  const decode = (value: string) =>
    value
      .replace(/_x000D_/g, "")
      .replace(/_x000A_/g, "\n")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&")
  const errors = [...text.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => decode(m[1])).join("").trim()
  const rest = text.replace(/#< CLIXML\s*/g, "").replace(/<Objs[\s\S]*?<\/Objs>/g, "").trim()
  return [rest, errors].filter(Boolean).join("\n")
}

/** Execute une commande PowerShell sur un PC distant via SSH. */
async function viaSSH(host: RemoteHost, command: string): Promise<{ output: string; code: number }> {
  // Le shell par defaut sur fix est PowerShell. On passe la commande en
  // base64 via -EncodedCommand pour eviter tout probleme de guillemets.
  const script = `$ProgressPreference = 'SilentlyContinue'\n${command}`
  const encoded = encodePS(script)
  const result = await run("ssh", [
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "ConnectTimeout=8",
    "-o", "BatchMode=yes",
    "-o", "LogLevel=ERROR",
    `${host.user}@${host.host}`,
    `powershell.exe -NoProfile -EncodedCommand ${encoded}`
  ], 30_000)

  const output = [cleanClixml(result.stdout), cleanClixml(result.stderr)].filter(Boolean).join("\n")
  // Sur le serveur (Linux), si sa propre cle est refusee ou FIX injoignable de la : secours par la tablette, qui a aussi sa cle.
  if (process.platform !== "win32" && result.code === 255) {
    const { pcCommand } = await import("./mobile")
    const r = await pcCommand(
      "powershell",
      [`ssh -o ConnectTimeout=8 -o BatchMode=yes ${host.user}@${host.host} "powershell.exe -NoProfile -EncodedCommand ${encoded}"`],
      70_000
    )
    if (r.ok) return { output: cleanClixml(r.text) || "(pas de sortie)", code: 0 }
  }
  return { output: output || "(pas de sortie)", code: result.code }
}

/** Execute une commande PowerShell sur un PC distant via WinRM. */
async function viaWinRM(host: RemoteHost, command: string): Promise<{ output: string; code: number }> {
  // Invoke-Command via PowerShell local.
  // WinRM via Tailscale fonctionne avec l'authentification Windows integree
  // si les deux PC sont sur le meme compte Microsoft.
  const psCmd = `Invoke-Command -ComputerName ${host.host} -ScriptBlock { ${command.replace(/"/g, '\\"')} } 2>&1 | Out-String`

  const result = await run("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd
  ], 30_000)

  return {
    output: result.stdout || result.stderr || "(pas de sortie)",
    code: result.code
  }
}

/** Teste la connectivite vers un PC distant. */
export async function testConnection(host: RemoteHost): Promise<{ ok: boolean; method: string; detail: string }> {
  // PC relie par le connecteur : c'est son agent qui repond, pas SSH.
  if (host.method === "agent") {
    const status = await remoteStatus()
    return status
      ? { ok: true, method: "agent", detail: `Connecteur JARVIS ${status.version} en ligne sur ${host.alias}.` }
      : { ok: false, method: "agent", detail: `Le connecteur JARVIS de ${host.alias} ne repond pas : PC eteint, ou connecteur ferme.` }
  }
  // Portes fermees : inutile d'attendre vingt secondes les delais de SSH puis de WinRM pour
  // l'apprendre. On dit tout de suite ce qu'il en est : eteint, ou allume mais coupe de Tailscale.
  const [sshUp, winrmUp] = await Promise.all([portOpen(host.host, 22, 3000), portOpen(host.host, 5985, 3000)])
  if (!sshUp && !winrmUp) {
    const presence = await remotePresence(host.alias).catch(() => null)
    return { ok: false, method: "aucune", detail: presence?.detail ?? `${host.alias} ne repond pas.` }
  }

  // Essai SSH
  const ssh = await viaSSH(host, "hostname")
  if (ssh.code === 0) {
    return { ok: true, method: "ssh", detail: `SSH OK - ${ssh.output}` }
  }

  // Essai WinRM
  const winrm = await viaWinRM(host, "hostname")
  if (winrm.code === 0) {
    host.method = "winrm"
    return { ok: true, method: "winrm", detail: `WinRM OK - ${winrm.output}` }
  }

  return {
    ok: false,
    method: "aucune",
    detail: `SSH: ${ssh.output.slice(0, 100)} / WinRM: ${winrm.output.slice(0, 100)}`
  }
}

/** Execute une commande sur le PC distant, avec la methode configuree. */
export async function remoteExec(command: string, hostAlias?: string): Promise<{ output: string; code: number; host: string }> {
  const host = hostAlias
    ? hosts.find((h) => h.alias.toLowerCase() === hostAlias.toLowerCase() || h.host === hostAlias)
    : hosts[0]

  if (!host) {
    return { output: "Aucun PC distant configure.", code: 1, host: "inconnu" }
  }
  if (host.method === "agent") return { output: CONNECTOR_ONLY, code: 1, host: host.alias }

  const result = host.method === "winrm"
    ? await viaWinRM(host, command)
    : await viaSSH(host, command)

  return { ...result, host: host.alias }
}

/**
 * Ouvre une application A L'ECRAN du PC distant. Une commande SSH tourne dans
 * la session 0, invisible : on passe donc par une tache planifiee ephemere,
 * executee dans la session de bureau de l'utilisateur connecte.
 * `target` : nom d'application, nom de raccourci du menu Demarrer, chemin ou URL.
 */
export async function remoteLaunch(target: string, hostAlias?: string): Promise<{ output: string; code: number; host: string }> {
  const quoted = target.trim().replace(/'/g, "''")
  const script = `
$target = '${quoted}'
$resolved = $null
if (Test-Path -LiteralPath $target) { $resolved = (Resolve-Path -LiteralPath $target).Path }
elseif ($target -notmatch '^[a-z]+://') {
  $roots = @("$env:APPDATA\\Microsoft\\Windows\\Start Menu", "$env:ProgramData\\Microsoft\\Windows\\Start Menu", "$env:USERPROFILE\\Desktop", "$env:PUBLIC\\Desktop")
  $links = Get-ChildItem $roots -Recurse -Include *.lnk,*.url -ErrorAction SilentlyContinue
  $hit = $links | Where-Object { $_.BaseName -eq $target } | Select-Object -First 1
  if (-not $hit) { $hit = $links | Where-Object { $_.BaseName -like "*$target*" } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1 }
  if ($hit) { $resolved = $hit.FullName }
}
if (-not $resolved) { $resolved = $target }
$name = 'JarvisLaunch'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c start "" "' + $resolved + '"')
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 2
Unregister-ScheduledTask -TaskName $name -Confirm:$false
"Ouvert a l'ecran : " + $resolved
`
  return remoteExec(script, hostAlias)
}

/* ------------------------------------------------------------------ */
/* Reveil, veille, ecran en direct, sentinelle                         */
/* ------------------------------------------------------------------ */

/** Paquet magique Wake-on-LAN : 6 x FF puis 16 fois l'adresse MAC, en diffusion. */
export async function wakeHost(hostAlias?: string): Promise<string> {
  const host = hostAlias ? hosts.find((h) => h.alias.toLowerCase() === hostAlias.toLowerCase()) : hosts[0]
  if (!host?.mac) return "Adresse materielle inconnue pour ce PC."
  const mac = Buffer.from(host.mac.replace(/[^0-9a-f]/gi, ""), "hex")
  if (mac.length !== 6) return "Adresse materielle invalide."
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => mac)])
  const { createSocket } = await import("node:dgram")
  const { networkInterfaces } = await import("node:os")
  const targets = new Set(["255.255.255.255"])
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family !== "IPv4" || addr.internal || addr.address.startsWith("100.")) continue
      const ip = addr.address.split(".").map(Number)
      const mask = addr.netmask.split(".").map(Number)
      targets.add(ip.map((part, i) => (part & mask[i]) | (~mask[i] & 255)).join("."))
    }
  }
  const socket = createSocket("udp4")
  await new Promise<void>((resolve) => socket.bind(() => resolve()))
  socket.setBroadcast(true)
  const sends: Promise<void>[] = []
  for (let round = 0; round < 3; round++) {
    for (const target of targets) {
      for (const port of [9, 7]) {
        sends.push(new Promise((resolve) => socket.send(packet, port, target, () => resolve())))
      }
    }
  }
  await Promise.all(sends)
  socket.close()
  const presence = await remotePresence(host.alias).catch(() => null)
  if (presence && presence.state !== "eteint") return `Signal de reveil envoye a ${host.alias}, mais ce n'est pas le probleme : ${presence.detail}`
  return `Signal de reveil envoye a ${host.alias}.`
}

/**
 * Pourquoi le PC distant ne repond pas. Lecture seule, sans rien modifier chez lui :
 * - « session » : il repond sur le reseau prive (Tailscale), mais son agent JARVIS ne tourne
 *   pas : session Windows fermee ou agent arrete ;
 * - « reseau-prive » : il repond sur le reseau de la maison mais plus sur Tailscale (cas du
 *   17/11/2026 : session fermee par un bureau a distance, et Tailscale regle pour ne marcher
 *   que session ouverte). Le signal de reveil n'y change rien ;
 * - « eteint » : aucune reponse nulle part (eteint, en veille, ou hors du reseau).
 * Les adresses du reseau de la maison sont lues dans ce que Tailscale sait de lui.
 */
export type RemotePresence = { state: "session" | "reseau-prive" | "eteint"; detail: string; lan?: string }

function portOpen(host: string, port: number, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    import("node:net").then(({ connect }) => {
      const socket = connect({ host, port, timeout: ms }, () => {
        socket.destroy()
        resolve(true)
      })
      socket.on("timeout", () => {
        socket.destroy()
        resolve(false)
      })
      socket.on("error", () => resolve(false))
    })
  })
}

async function lanAddresses(tailscaleIp: string): Promise<string[]> {
  for (const exe of ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe"]) {
    const res = await run(exe, ["debug", "netmap"], 8000)
    if (res.code !== 0 || !res.stdout) continue
    try {
      const map = JSON.parse(res.stdout) as { Peers?: { Addresses?: string[]; Endpoints?: string[] }[] }
      const peer = (map.Peers ?? []).find((p) => (p.Addresses ?? []).some((a) => a.split("/")[0] === tailscaleIp))
      const ips = (peer?.Endpoints ?? [])
        .map((e) => /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(e)?.[1] ?? "")
        .filter((ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
      return [...new Set(ips)]
    } catch {
      return []
    }
  }
  return []
}

let presenceCache: { at: number; key: string; value: RemotePresence } | null = null

export async function remotePresence(hostAlias?: string): Promise<RemotePresence> {
  const host = hostAlias ? hosts.find((h) => h.alias.toLowerCase() === hostAlias.toLowerCase()) : hosts[0]
  if (!host) return { state: "eteint", detail: "PC inconnu." }
  if (presenceCache && presenceCache.key === host.host && Date.now() - presenceCache.at < 30_000) return presenceCache.value
  const keep = (value: RemotePresence) => {
    presenceCache = { at: Date.now(), key: host.host, value }
    return value
  }
  if (await portOpen(host.host, 22, 2500)) {
    return keep({ state: "session", detail: `${host.alias} est allume et joignable, mais son agent JARVIS ne repond pas : session Windows fermee, ou agent arrete. Ouvrir la session le relance.` })
  }
  for (const ip of await lanAddresses(host.host)) {
    if (await portOpen(ip, 22, 1200)) {
      return keep({
        state: "reseau-prive",
        lan: ip,
        detail: `${host.alias} est allume (il repond sur le reseau de la maison, ${ip}) mais son Tailscale est coupe : c'est souvent une session Windows fermee. Le signal de reveil n'y change rien ; ouvrir sa session sur place retablit la liaison.`
      })
    }
  }
  return keep({ state: "eteint", detail: `${host.alias} ne repond nulle part : eteint, en veille, ou hors du reseau.` })
}

/** Attend que le PC distant reponde en SSH (apres un reveil). */
export async function waitOnline(timeoutMs = 90_000, hostAlias?: string): Promise<boolean> {
  const host = hostAlias ? hosts.find((h) => h.alias.toLowerCase() === hostAlias.toLowerCase()) : hosts[0]
  if (!host) return false
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if ((await testConnection(host)).ok) return true
    await new Promise((resolve) => setTimeout(resolve, 8000))
  }
  return false
}

/** Mise en veille (S3), la seule dont le Wi-Fi sait reveiller le PC. */
export async function sleepHost(hostAlias?: string) {
  return remoteExec(
    "Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Seconds 2; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) | Out-Null; 'veille'",
    hostAlias
  )
}

/* ------------------------------------------------------------------ */
/* Agent JARVIS du PC fixe (ecran, webcam, jeu)                         */
/* ------------------------------------------------------------------ */

const AGENT_PORT = 8778
const AGENT_FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "agent.json")
const AGENT_SOURCE = join(__dirname, "..", "..", "agent")

const GAMES = [
  "cod.exe", "cod24-cod.exe", "bo6.exe", "cs2.exe", "valorant-win64-shipping.exe", "fortniteclient-win64-shipping.exe",
  "rocketleague.exe", "league of legends.exe", "r5apex.exe", "r5apex_dx12.exe", "gta5.exe", "gta5_enhanced.exe",
  "eldenring.exe", "overwatch.exe", "destiny2.exe", "rainbowsix.exe", "fc25.exe", "fc26.exe", "marvel-win64-shipping.exe",
  "helldivers2.exe", "rdr2.exe", "cyberpunk2077.exe", "bf2042.exe", "bf6.exe", "dota2.exe", "tslgame.exe",
  "escapefromtarkov.exe", "deadlock.exe", "minecraft.windows.exe"
]

export const REMOTE_DESKTOP_UNAVAILABLE =
  "l'agent JARVIS du PC fixe ne repond pas. Dites « installe l'agent sur le PC fixe », ou verifiez que la fenetre JARVIS Agent tourne sur fix."

async function agentToken(): Promise<string> {
  try {
    const parsed = JSON.parse((await readFile(AGENT_FILE, "utf8")).replace(/^\uFEFF/, ""))
    if (typeof parsed?.token === "string" && parsed.token.length >= 16) return parsed.token
  } catch {
    /* premiere installation */
  }
  const token = randomBytes(18).toString("hex")
  await mkdir(join(AGENT_FILE, ".."), { recursive: true })
  await writeFile(AGENT_FILE, JSON.stringify({ token }, null, 2), "utf8")
  return token
}

export async function agentFetch(path: string, init: RequestInit = {}, timeout = 15_000): Promise<Response | null> {
  const host = hosts[0]
  if (!host) return null
  const headers = { ...(init.headers as Record<string, string> | undefined), "x-jarvis-token": await agentToken() }
  // Connecteur appaire : liaison chiffree, et seul SON certificat est accepte.
  if (host.cert) return pinnedFetch(host.host, AGENT_PORT, path, host.cert, { method: init.method ?? "GET", headers, body: init.body }, timeout)
  try {
    return await fetch(`http://${host.host}:${AGENT_PORT}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeout) })
  } catch {
    return null
  }
}

/** Requete HTTPS vers un poste dont on a retenu le certificat ; null si injoignable ou si ce n'est pas lui. */
function pinnedFetch(
  host: string,
  port: number,
  path: string,
  cert: string,
  init: { method: string; headers: Record<string, string>; body?: unknown },
  timeout: number
): Promise<Response | null> {
  const body = init.body === undefined || init.body === null ? null : Buffer.from(String(init.body))
  return new Promise((resolve) => {
    const req = httpsRequest(
      {
        host,
        port,
        path,
        method: init.method,
        timeout,
        agent: false,
        // L'empreinte du certificat retenu fait foi (voir endWhenPinned), pas une chaine d'autorites.
        rejectUnauthorized: false,
        headers: { ...init.headers, ...(body ? { "content-length": String(body.length) } : {}) }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => {
          const status = res.statusCode ?? 502
          const type = String(res.headers["content-type"] ?? "application/octet-stream")
          resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers: { "content-type": type } }))
        })
        res.on("error", () => resolve(null))
      }
    )
    req.on("timeout", () => req.destroy(new Error("delai depasse")))
    req.on("error", () => resolve(null))
    endWhenPinned(req, cert, body ?? undefined)
  })
}

export type AgentStatus = { gaming: boolean; game: string | null; sentinel: boolean; version: string }

export async function remoteStatus(): Promise<AgentStatus | null> {
  const res = await agentFetch("/status", {}, 5000)
  return res?.ok ? ((await res.json()) as AgentStatus) : null
}

const GAME_NAMES: Record<string, string> = {
  "cod.exe": "Call of Duty", "cod24-cod.exe": "Call of Duty", "bo6.exe": "Black Ops 6", "cs2.exe": "Counter-Strike 2",
  "valorant-win64-shipping.exe": "Valorant", "fortniteclient-win64-shipping.exe": "Fortnite", "rocketleague.exe": "Rocket League",
  "league of legends.exe": "League of Legends", "r5apex.exe": "Apex Legends", "r5apex_dx12.exe": "Apex Legends", "gta5.exe": "GTA V",
  "gta5_enhanced.exe": "GTA V", "eldenring.exe": "Elden Ring", "overwatch.exe": "Overwatch", "destiny2.exe": "Destiny 2",
  "rainbowsix.exe": "Rainbow Six", "fc25.exe": "EA FC 25", "fc26.exe": "EA FC 26", "marvel-win64-shipping.exe": "Marvel Rivals",
  "helldivers2.exe": "Helldivers 2", "rdr2.exe": "Red Dead Redemption 2", "cyberpunk2077.exe": "Cyberpunk 2077",
  "bf2042.exe": "Battlefield 2042", "bf6.exe": "Battlefield 6", "dota2.exe": "Dota 2", "tslgame.exe": "PUBG",
  "escapefromtarkov.exe": "Tarkov", "deadlock.exe": "Deadlock", "minecraft.windows.exe": "Minecraft"
}

export const gameName = (exe: string | null | undefined) => (exe ? GAME_NAMES[exe.toLowerCase()] ?? exe.replace(/\.exe$/i, "") : "")

/** Temps de jeu par jeu sur `days` jours (null si l'agent est absent). */
export async function remoteGames(days = 7): Promise<{ game: string; minutes: number; maxGpu: number | null }[] | null> {
  const res = await agentFetch(`/games?days=${days}`, {}, 8000)
  if (!res?.ok) return null
  const data = (await res.json()) as { games: { game: string; minutes: number; maxGpu?: number | null }[] }
  const merged = new Map<string, { minutes: number; maxGpu: number | null }>()
  for (const g of data.games) {
    const name = gameName(g.game)
    const prev = merged.get(name) ?? { minutes: 0, maxGpu: null }
    merged.set(name, { minutes: prev.minutes + g.minutes, maxGpu: Math.max(prev.maxGpu ?? 0, g.maxGpu ?? 0) || null })
  }
  return [...merged.entries()].map(([game, v]) => ({ game, ...v })).sort((a, b) => b.minutes - a.minutes)
}

export type FixHealth = {
  gpu: { name: string; temp: number; util: number; power: number } | null
  cpu: number
  mem: number
  uptimeHours: number
  sessionMaxGpu: number | null
  clips: boolean
}

export async function remoteHealth(): Promise<FixHealth | null> {
  const res = await agentFetch("/health", {}, 8000)
  return res?.ok ? ((await res.json()) as FixHealth) : null
}

/** Enregistre les 30 a 40 dernieres secondes de la partie en cours. */
export async function remoteClip(): Promise<string> {
  const res = await agentFetch("/clip", { method: "POST" }, 45_000)
  if (!res) return `Impossible : ${REMOTE_DESKTOP_UNAVAILABLE}`
  const body = (await res.json().catch(() => ({}))) as { file?: string; error?: string }
  if (!res.ok) return body.error === "aucune partie en cours" ? "Aucune partie en cours sur le PC fixe, monsieur : rien a clipper." : `Clip impossible : ${body.error}.`
  return `Clip enregistre, monsieur : les 40 dernieres secondes, dans Videos, JARVIS Clips.`
}

export type MediaAction = "playpause" | "next" | "prev" | "volup" | "voldown" | "mute" | "discordmute"

export async function remoteMedia(action: MediaAction): Promise<boolean> {
  const res = await agentFetch(`/media?action=${action}`, { method: "POST" }, 10_000)
  return Boolean(res?.ok)
}

export async function remoteScreenshot(_hostAlias?: string): Promise<Buffer | null> {
  const res = await agentFetch("/screen.jpg", {}, 20_000)
  return res?.ok ? Buffer.from(await res.arrayBuffer()) : null
}

export async function remoteSentinel(armed: boolean, _topic: string, _hostAlias?: string): Promise<string> {
  const res = await agentFetch(`/sentinel?on=${armed ? 1 : 0}`, { method: "POST" })
  if (!res) return armed ? `Sentinelle du PC fixe : ${REMOTE_DESKTOP_UNAVAILABLE}` : ""
  const body = (await res.json().catch(() => ({}))) as { state?: string; error?: string }
  if (!res.ok) return `Sentinelle du PC fixe : ${body.error ?? "erreur"}.`
  return armed ? "Sentinelle du PC fixe armee, webcam Elgato." : "Sentinelle du PC fixe desactivee."
}

/** Ouvre une application a l'ecran du PC fixe via l'agent (null si l'agent est absent). */
export async function agentLaunch(target: string): Promise<string | null> {
  const res = await agentFetch("/launch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ target })
  })
  if (!res) return null
  const body = (await res.json().catch(() => ({}))) as { opened?: string; error?: string }
  return res.ok ? `Ouvert a l'ecran : ${body.opened}` : `Echec : ${body.error}`
}

function copyFiles(host: RemoteHost, files: string[], remoteDir: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      "scp",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", ...files, `${host.user}@${host.host}:${remoteDir}/`],
      { timeout: 60_000, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => resolve({ code: error ? 1 : 0, output: String(stderr || stdout || "").trim() })
    )
  })
}

/**
 * Installe l'agent sur le PC fixe, a decouvert : fichiers copies dans
 * JarvisAgent, regle de pare-feu limitee a Tailscale, raccourci visible dans
 * le dossier Demarrage, puis lancement (fenetre reduite « JARVIS Agent »).
 */
export async function deployAgent(actionDisarm: string | null, topic: string, relay: string | null = null): Promise<string> {
  const host = hosts[0]
  if (!host) return "Aucun PC distant configure."
  const token = await agentToken()
  const configPath = join(process.env.TEMP ?? homedir(), "agent-config.json")
  await writeFile(
    configPath,
    JSON.stringify({ token, port: AGENT_PORT, topic, relay, camera: host.camera ?? "", actionDisarm, games: GAMES }, null, 2),
    "utf8"
  )
  const prepare = await remoteExec("New-Item -ItemType Directory -Force (Join-Path $HOME 'JarvisAgent') | Out-Null; 'ok'")
  if (prepare.code !== 0) return `PC fixe injoignable : ${prepare.output}`
  const files = ["agent.js", "start-agent.cmd", "install.cmd"].map((f) => join(AGENT_SOURCE, f))
  const copy = await copyFiles(host, [...files, configPath], "JarvisAgent")
  await unlink(configPath).catch(() => {})
  if (copy.code !== 0) return `Copie des fichiers impossible : ${copy.output}`
  await remoteExec(
    `if (-not (Get-NetFirewallRule -DisplayName 'JARVIS Agent' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName 'JARVIS Agent' -Direction Inbound -Protocol TCP -LocalPort ${AGENT_PORT} -RemoteAddress 100.64.0.0/10 -Action Allow -Profile Any | Out-Null }; 'ok'`
  )
  // Si un agent tourne deja, on le relance pour qu'il prenne la nouvelle version.
  await remoteExec("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'agent\\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; 'ok'")
  const launch = await remoteLaunch(`C:\\Users\\${host.user}\\JarvisAgent\\install.cmd`)
  if (launch.code !== 0) return `Lancement de l'agent impossible : ${launch.output}`
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    const status = await remoteStatus()
    if (status) return `Agent JARVIS ${status.version} installe et en ligne sur ${host.alias}.`
  }
  return "Agent copie et lance, mais il ne repond pas encore. Verifiez la fenetre JARVIS Agent sur le PC fixe."
}

/** Informations systeme du PC distant : hostname, OS, CPU, RAM, disque. */
export async function remoteInfo(hostAlias?: string): Promise<string> {
  const cmd = [
    "$h = hostname",
    "$os = (Get-CimInstance Win32_OperatingSystem).Caption",
    "$cpu = (Get-CimInstance Win32_Processor).Name",
    "$ramTotal = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)",
    "$ramFree = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 1)",
    "$disk = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { \"$($_.DeviceID) $([math]::Round($_.FreeSpace/1GB,1))/$([math]::Round($_.Size/1GB,1)) Go\" }",
    "\"$h | $os | $cpu | RAM: ${ramFree}/${ramTotal} Go | $($disk -join ', ')\"",
  ].join("; ")

  const result = await remoteExec(cmd, hostAlias)
  return result.code === 0 ? result.output : `Erreur: ${result.output}`
}
