import { execFile, spawn } from "node:child_process"
import { timingSafeEqual } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createServer } from "node:https"
import { cpus, freemem, homedir, hostname, tmpdir, totalmem, uptime, userInfo } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"

/**
 * Connecteur JARVIS pour macOS et Linux.
 *
 * Meme role que le connecteur Windows : ce poste se laisse piloter par un
 * JARVIS principal (ouvrir une application, voir l'ecran, piloter la lecture,
 * lire son etat). Meme appairage par code, meme liaison chiffree avec
 * certificat epingle. Un seul fichier, lance par Node ; marche aussi sur une
 * machine sans ecran (serveur).
 *
 *   jarvis-connector pair [code] [adresse]   relie ce poste a un JARVIS principal
 *   jarvis-connector run                     fait tourner le connecteur (service)
 *   jarvis-connector status                  dit ou il en est
 *   jarvis-connector uninstall               retire le service et la configuration
 *
 * Par securite, il n'execute aucune commande arbitraire : seulement les actions
 * precises ci-dessous, sur des cibles controlees, sans passer par un shell.
 */

const VERSION = "1.0.0"
const HOME = process.env.JARVIS_CONNECTOR_HOME || join(homedir(), ".jarvis-connector")
const CONFIG = join(HOME, "config.json")
const PORT = 8778
const MAC = process.platform === "darwin"

// Les modules partages avec l'application rangent le certificat sous ce dossier
// (ils lisent LOCALAPPDATA a leur chargement, d'ou les imports differes plus bas).
process.env.LOCALAPPDATA = HOME

type Config = { token: string; port: number; main: string }

function loadConfig(): Config | null {
  try {
    const parsed = JSON.parse(readFileSync(CONFIG, "utf8"))
    return typeof parsed?.token === "string" && parsed.token.length >= 16 ? { token: parsed.token, port: Number(parsed.port) || PORT, main: String(parsed.main ?? "JARVIS") } : null
  } catch {
    return null
  }
}

function run(cmd: string, args: string[], timeout = 15_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ ok: !error, out: String(stdout || stderr || "").trim() }))
  })
}

async function has(cmd: string): Promise<boolean> {
  return (await run("/bin/sh", ["-c", `command -v ${cmd.replace(/[^\w.+-]/g, "")}`], 5000)).ok
}

/* ------------------------------------------------------------------ */
/* Actions                                                              */
/* ------------------------------------------------------------------ */

/** Ouvre une adresse web, un fichier existant ou une application nommee. Jamais d'arguments libres. */
async function launch(target: string): Promise<{ opened?: string; error?: string }> {
  const clean = target.trim()
  if (!clean || clean.length > 400) return { error: "cible manquante" }
  const isUrl = /^https?:\/\/[^\s]+$/i.test(clean)
  const isFile = !isUrl && clean.startsWith("/") && existsSync(clean)
  const isName = /^[\p{L}\p{N} ._+-]{1,60}$/u.test(clean)
  if (isUrl || isFile) {
    const res = await run(MAC ? "open" : "xdg-open", [clean])
    return res.ok ? { opened: clean } : { error: res.out || "ouverture impossible" }
  }
  if (!isName) return { error: "cible refusee : donnez un nom d'application, un chemin existant ou une adresse web" }
  if (MAC) {
    const res = await run("open", ["-a", clean])
    return res.ok ? { opened: clean } : { error: `application introuvable : ${clean}` }
  }
  // Linux : par son nom d'application de bureau, sinon par sa commande, sans argument.
  const id = clean.toLowerCase().replace(/\s+/g, "-")
  if ((await has("gtk-launch")) && (await run("gtk-launch", [id], 8000)).ok) return { opened: clean }
  if (await has(id)) {
    spawn(id, [], { detached: true, stdio: "ignore" }).unref()
    return { opened: clean }
  }
  return { error: `application introuvable : ${clean}` }
}

/** Capture de l'ecran en JPEG, avec l'outil disponible sur ce poste. */
async function screenshot(): Promise<Buffer | null> {
  const file = join(tmpdir(), `jarvis-connector-${process.pid}.jpg`)
  const tries: [string, string[]][] = MAC
    ? [["screencapture", ["-x", "-t", "jpg", file]]]
    : [
        ["grim", ["-t", "jpeg", file]],
        ["gnome-screenshot", ["-f", file]],
        ["spectacle", ["-b", "-n", "-o", file]],
        ["scrot", ["-o", file]],
        ["import", ["-window", "root", file]]
      ]
  for (const [cmd, args] of tries) {
    if (!MAC && !(await has(cmd))) continue
    rmSync(file, { force: true })
    const res = await run(cmd, args, 20_000)
    if (res.ok && existsSync(file)) {
      const data = readFileSync(file)
      rmSync(file, { force: true })
      if (data.length > 1000) return data
    }
  }
  return null
}

/** Lecture et volume. */
async function media(action: string): Promise<boolean> {
  if (MAC) {
    const player = (verb: string) =>
      `if application "Spotify" is running then\ntell application "Spotify" to ${verb}\nelse\ntell application "Music" to ${verb}\nend if`
    const scripts: Record<string, string> = {
      playpause: player("playpause"),
      next: player("next track"),
      prev: player("previous track"),
      volup: "set volume output volume ((output volume of (get volume settings)) + 6)",
      voldown: "set volume output volume ((output volume of (get volume settings)) - 6)",
      mute: "set volume output muted not (output muted of (get volume settings))"
    }
    return scripts[action] ? (await run("osascript", ["-e", scripts[action]])).ok : false
  }
  const playerctl: Record<string, string> = { playpause: "play-pause", next: "next", prev: "previous" }
  if (playerctl[action]) return (await has("playerctl")) && (await run("playerctl", [playerctl[action]])).ok
  if (await has("pactl")) {
    if (action === "volup") return (await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", "+5%"])).ok
    if (action === "voldown") return (await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", "-5%"])).ok
    if (action === "mute") return (await run("pactl", ["set-sink-mute", "@DEFAULT_SINK@", "toggle"])).ok
  }
  if (await has("amixer")) {
    if (action === "volup") return (await run("amixer", ["-q", "set", "Master", "5%+"])).ok
    if (action === "voldown") return (await run("amixer", ["-q", "set", "Master", "5%-"])).ok
    if (action === "mute") return (await run("amixer", ["-q", "set", "Master", "toggle"])).ok
  }
  return false
}

/** Charge du processeur sur un court instant (0 a 100). */
function cpuLoad(): Promise<number> {
  const snap = () =>
    cpus().reduce(
      (acc, cpu) => {
        for (const value of Object.values(cpu.times)) acc.total += value
        acc.idle += cpu.times.idle
        return acc
      },
      { total: 0, idle: 0 }
    )
  const before = snap()
  return new Promise((resolve) =>
    setTimeout(() => {
      const after = snap()
      const total = after.total - before.total
      resolve(total > 0 ? Math.round((1 - (after.idle - before.idle) / total) * 100) : 0)
    }, 300)
  )
}

/* ------------------------------------------------------------------ */
/* Serveur de l'agent                                                   */
/* ------------------------------------------------------------------ */

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage, limit = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = ""
    req.setEncoding("utf8")
    req.on("data", (chunk: string) => {
      out += chunk
      if (out.length > limit) reject(new Error("trop long"))
    })
    req.on("end", () => resolve(out))
    req.on("error", reject)
  })
}

async function serve(): Promise<void> {
  const config = loadConfig()
  if (!config) {
    console.error("Ce poste n'est pas encore relie. Lancez : jarvis-connector pair")
    process.exit(2)
  }
  const { identity } = await import("../main/tls")
  const own = await identity()
  const wanted = Buffer.from(config.token)

  const server = createServer({ cert: own.cert, key: own.key }, (req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "https://connecteur")
      const given = Buffer.from(String(req.headers["x-jarvis-token"] ?? ""))
      if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return json(res, 401, { error: "acces refuse" })

      if (req.method === "GET" && url.pathname === "/status") {
        return json(res, 200, { version: `${VERSION} (${MAC ? "macOS" : "Linux"})`, gaming: false, game: null, sentinel: false, camera: "" })
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { gpu: null, cpu: await cpuLoad(), mem: Math.round((1 - freemem() / totalmem()) * 100), uptimeHours: uptime() / 3600, sessionMaxGpu: null, clips: false })
      }
      if (req.method === "GET" && url.pathname === "/screen.jpg") {
        const shot = await screenshot()
        if (!shot) return json(res, 503, { error: "capture d'ecran indisponible sur ce poste (pas d'ecran, ou aucun outil de capture)" })
        res.writeHead(200, { "content-type": "image/jpeg", "content-length": shot.length, "cache-control": "no-store" })
        return res.end(shot)
      }
      if (req.method === "POST" && url.pathname === "/launch") {
        let target = ""
        try {
          target = String(JSON.parse(await readBody(req))?.target ?? "")
        } catch {
          return json(res, 400, { error: "demande illisible" })
        }
        const result = await launch(target)
        return json(res, result.opened ? 200 : 404, result)
      }
      if (req.method === "POST" && url.pathname === "/media") {
        const ok = await media(String(url.searchParams.get("action") ?? ""))
        return json(res, ok ? 200 : 501, ok ? { ok: true } : { error: "action indisponible sur ce poste" })
      }
      return json(res, 501, { error: "indisponible sur ce systeme" })
    })().catch(() => {
      if (!res.headersSent) json(res, 500, { error: "erreur interne" })
    })
  })
  server.on("error", (error) => {
    console.error("Le connecteur ne peut pas ecouter :", error.message)
    process.exit(1)
  })
  server.listen(config.port, "0.0.0.0", () => console.log(`Connecteur JARVIS ${VERSION} en ecoute sur le port ${config.port}, relie a ${config.main}.`))
}

/* ------------------------------------------------------------------ */
/* Appairage et service                                                 */
/* ------------------------------------------------------------------ */

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close()
      resolve(answer.trim())
    })
  )
}

async function pair(codeArg?: string, addressArg?: string): Promise<void> {
  const { discoverMains, pairWith, CODE_DIGITS } = await import("../main/pairing")
  const { identity } = await import("../main/tls")
  mkdirSync(HOME, { recursive: true })

  console.log("\nSur votre JARVIS principal, dites : « Jarvis, appaire un appareil ».")
  console.log(`Un code a ${CODE_DIGITS} chiffres s'affiche sur son ecran.\n`)

  let address = addressArg ?? ""
  if (!address) {
    process.stdout.write("Recherche du JARVIS principal sur le reseau... ")
    const found = await discoverMains(3000)
    if (found.length === 1) {
      address = `${found[0].address}:${found[0].port}`
      console.log(`trouve : ${found[0].name} (${found[0].address}).`)
    } else if (found.length > 1) {
      console.log("plusieurs trouves :")
      found.forEach((m, i) => console.log(`  ${i + 1}. ${m.name} (${m.address})`))
      const pick = Number(await ask("Lequel ? (numero) ")) || 1
      const chosen = found[Math.min(found.length, Math.max(1, pick)) - 1]
      address = `${chosen.address}:${chosen.port}`
    } else {
      console.log("aucun trouve.")
      address = await ask("Adresse du JARVIS principal (affichee avec le code) : ")
    }
  }
  const code = codeArg ?? (await ask("Code d'appairage : "))

  const own = await identity()
  const answer = await pairWith(address, code, "connector", own.cert)
  if (!answer.ok) {
    console.error(`\nAppairage refuse : ${answer.error}`)
    process.exit(1)
  }
  if (!answer.agentToken) {
    console.error("\nLe JARVIS principal n'a pas remis la cle du connecteur : mettez-le a jour.")
    process.exit(1)
  }
  const config: Config = { token: answer.agentToken, port: PORT, main: answer.name }
  writeFileSync(CONFIG, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 })
  console.log(`\nCe poste (${hostname()}) est relie a ${answer.name}.`)
}

const UNIT = join(homedir(), ".config", "systemd", "user", "jarvis-connector.service")
const PLIST = join(homedir(), "Library", "LaunchAgents", "com.jarvis.connector.plist")

/** Fait demarrer le connecteur avec la session (systemd sur Linux, launchd sur macOS). */
async function installService(): Promise<void> {
  const node = process.execPath
  const script = process.argv[1]
  if (MAC) {
    mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true })
    const xml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    writeFileSync(
      PLIST,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.jarvis.connector</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(join(HOME, "connecteur.log"))}</string>
  <key>StandardErrorPath</key><string>${xml(join(HOME, "connecteur.log"))}</string>
</dict></plist>
`,
      "utf8"
    )
    await run("launchctl", ["unload", PLIST])
    const res = await run("launchctl", ["load", "-w", PLIST])
    console.log(res.ok ? "Le connecteur demarre avec votre session (launchd)." : `Service non installe : ${res.out}\nLancez-le a la main : "${node}" "${script}" run`)
    console.log("Pour la capture d'ecran, macOS demandera une fois l'autorisation « Enregistrement de l'ecran ».")
    return
  }
  if (!(await has("systemctl"))) {
    console.log(`Pas de systemd sur ce poste. Lancez le connecteur a la main : "${node}" "${script}" run`)
    return
  }
  mkdirSync(join(homedir(), ".config", "systemd", "user"), { recursive: true })
  writeFileSync(
    UNIT,
    `[Unit]
Description=Connecteur JARVIS
After=network-online.target

[Service]
ExecStart="${node}" "${script}" run
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`,
    "utf8"
  )
  await run("systemctl", ["--user", "daemon-reload"])
  const res = await run("systemctl", ["--user", "enable", "--now", "jarvis-connector.service"])
  if (!res.ok) {
    console.log(`Service non installe : ${res.out}\nLancez-le a la main : "${node}" "${script}" run`)
    return
  }
  console.log("Le connecteur demarre avec votre session (systemd).")
  // Sur un serveur sans session ouverte, il faut autoriser les services de l'utilisateur a tourner sans lui.
  const linger = await run("loginctl", ["enable-linger", userInfo().username])
  if (!linger.ok) console.log(`Pour qu'il tourne meme sans session ouverte : sudo loginctl enable-linger ${userInfo().username}`)
}

async function uninstall(): Promise<void> {
  if (MAC) {
    await run("launchctl", ["unload", PLIST])
    rmSync(PLIST, { force: true })
  } else if (await has("systemctl")) {
    await run("systemctl", ["--user", "disable", "--now", "jarvis-connector.service"])
    rmSync(UNIT, { force: true })
    await run("systemctl", ["--user", "daemon-reload"])
  }
  rmSync(HOME, { recursive: true, force: true })
  console.log("Connecteur retire de ce poste.")
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === "run") return serve()
  if (command === "pair") {
    // Les options (--no-service) ne sont ni un code ni une adresse.
    const values = rest.filter((arg) => !arg.startsWith("--"))
    await pair(values[0], values[1])
    if (!rest.includes("--no-service")) await installService()
    console.log("\nEssayez depuis votre JARVIS : « Jarvis, quel est l'etat de l'autre poste ? »")
    return
  }
  if (command === "status") {
    const config = loadConfig()
    console.log(config ? `Relie a ${config.main}, port ${config.port}.` : "Pas encore relie. Lancez : jarvis-connector pair")
    return
  }
  if (command === "uninstall") return uninstall()
  console.log(`Connecteur JARVIS ${VERSION} pour macOS et Linux

  pair [code] [adresse]   relie ce poste a votre JARVIS principal
  run                     fait tourner le connecteur
  status                  dit ou il en est
  uninstall               retire le connecteur de ce poste`)
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
