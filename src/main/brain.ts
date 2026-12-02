import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readdir, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { matches } from "./verify"

/**
 * Amorcage du cerveau local (OpenCode).
 *
 * Au premier lancement, si OpenCode n'est pas sur la machine, JARVIS telecharge
 * son CLI autonome (lignee 2.x, la meme que celle avec laquelle JARVIS est
 * eprouve), puis lance son serveur de fond. L'interface s'y connecte ensuite via
 * server.ts, comme avec l'app OpenCode desktop.
 *
 * Aucun compte n'est necessaire pour repondre : OpenCode fournit des modeles
 * gratuits. Relier un abonnement Claude est une etape optionnelle
 * (connectClaude), qui passe par Claude Code, comme le prevoit OpenCode.
 */

const DATA = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
const BRAIN_DIR = join(DATA, "Jarvis", "opencode")
const SYSTEM32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32")

/**
 * Version du cerveau : figee sur celle que JARVIS connait (API, evenements,
 * commandes `service`). La monter se fait ici, apres essai.
 */
export const BRAIN_VERSION = "2.2.5"

/**
 * Empreintes des archives de cette version (celles du registre npm). Une
 * archive qui ne correspond pas est refusee. A mettre a jour avec BRAIN_VERSION.
 */
const BRAIN_INTEGRITY: Record<string, string> = {
  "windows-x64": "sha512-vIMrmUIvlOgWSXzLkScyHvV2ilcX3YAzbCaZ3RaSH5EgG7XbYu6WeiMMgmE+NIW7QejzAeSXt2yWAJVyaKxp4A==",
  "windows-x64-baseline": "sha512-MSSHmCs7301UnYROwPZUjx081pbfuavFgvr0A8zFyAyKu2bP+fMxNvzKcWXLNC8cnFF1flQtFZQlvUbS0+QwEA=="
}

type Progress = (message: string) => void

/** Archive en cours de telechargement, et sa taille approximative (pour la progression). */
export const BRAIN_ARCHIVE = join(BRAIN_DIR, "cli.tgz")
export const BRAIN_ARCHIVE_BYTES = 122_000_000

function ps(script: string, timeout = 600_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ ok: !error, out: String(stdout || stderr || "").trim() })
    )
  })
}

function runExe(exe: string, args: string[], timeout = 60_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(exe, args, { windowsHide: true, timeout, cwd: homedir(), maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout || stderr || "").trim() })
    )
  })
}

/** Cherche opencode.exe dans un dossier (a sa racine ou dans un sous-dossier). */
async function findExe(dir: string): Promise<string | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === "opencode.exe") return join(dir, entry.name)
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const found = await findExe(join(dir, entry.name))
        if (found) return found
      }
    }
  } catch {
    /* dossier absent */
  }
  return null
}

/** Chemin du CLI telecharge par JARVIS, ou null s'il n'est pas (encore) installe. */
export async function downloadedExe(): Promise<string | null> {
  return findExe(join(BRAIN_DIR, BRAIN_VERSION))
}

/**
 * Les processeurs sans AVX2 (PC anciens ou d'entree de gamme) ont besoin de la
 * variante « baseline ». Meme test que l'installateur officiel d'OpenCode.
 */
async function needsBaseline(): Promise<boolean> {
  const res = await ps(
    `(Add-Type -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(int f);' -Name K -Namespace JarvisCpu -PassThru)::IsProcessorFeaturePresent(40)`,
    30_000
  )
  return !/true/i.test(res.out)
}

/**
 * Telecharge et extrait le CLI OpenCode si absent. Idempotent : ne fait rien
 * s'il est deja la. Renvoie le chemin de l'exe, ou null en cas d'echec (hors
 * ligne, par exemple) : l'essai suivant reprendra de zero.
 */
export async function ensureBrainInstalled(progress?: Progress): Promise<string | null> {
  const already = await downloadedExe()
  if (already) return already

  const target = (await needsBaseline()) ? "windows-x64-baseline" : "windows-x64"
  const url = `https://registry.npmjs.org/@opencode/cli-${target}/-/cli-${target}-${BRAIN_VERSION}.tgz`
  const dir = join(BRAIN_DIR, BRAIN_VERSION)
  const archive = BRAIN_ARCHIVE

  progress?.("Premier démarrage : téléchargement du cerveau (environ 120 Mo)...")
  // Un essai precedent interrompu peut avoir laisse un dossier incomplet.
  await rm(dir, { recursive: true, force: true }).catch(() => {})
  await mkdir(dir, { recursive: true })

  const dl = await ps(`$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${archive}' -UseBasicParsing`)
  if (!dl.ok || !existsSync(archive)) {
    progress?.("Téléchargement du cerveau impossible. Vérifiez la connexion internet, JARVIS réessaiera au prochain démarrage.")
    return null
  }

  progress?.("Vérification du cerveau...")
  if (!(await matches(archive, BRAIN_INTEGRITY[target]))) {
    await rm(archive, { force: true }).catch(() => {})
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    progress?.("Le fichier du cerveau ne correspond pas à l'original : il a été refusé. JARVIS réessaiera au prochain démarrage.")
    return null
  }

  progress?.("Installation du cerveau...")
  // tar.exe est fourni avec Windows 10 et 11.
  const untar = await runExe(join(SYSTEM32, "tar.exe"), ["-xzf", archive, "-C", dir], 300_000)
  await rm(archive, { force: true }).catch(() => {})
  const exe = untar.ok ? await findExe(dir) : null
  if (!exe) {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    progress?.("Installation du cerveau impossible.")
    return null
  }
  return exe
}

/** Un port libre sur cette machine, choisi par le systeme. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      const port = typeof address === "object" && address ? address.port : 0
      probe.close(() => (port ? resolve(port) : reject(new Error("aucun port"))))
    })
  })
}

const RUNNING = /https?:\/\/127\.0\.0\.1:\d+/

/**
 * Lance le serveur de fond OpenCode (idempotent). Si son port habituel est deja
 * pris par un autre programme, on lui en attribue un libre et on recommence.
 */
export async function startBrainService(exe: string): Promise<boolean> {
  const running = async () => RUNNING.test((await runExe(exe, ["service", "status"], 15_000)).out)
  if (await running()) return true
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = await runExe(exe, ["service", "start"], 60_000)
    if (await running()) return true
    if (!/already in use|in use by another/i.test(start.out)) break
    const port = await freePort().catch(() => 0)
    if (!port) break
    await runExe(exe, ["service", "set", "port", String(port)], 15_000)
  }
  return false
}

/** Un abonnement Claude est-il deja relie au cerveau ? */
export async function claudeReady(exe: string): Promise<boolean> {
  const res = await runExe(exe, ["auth", "list"], 15_000)
  return res.ok && /claude/i.test(res.out) && /stored/i.test(res.out)
}

/**
 * Relie l'abonnement Claude de l'utilisateur (optionnel). OpenCode le fait par
 * « Claude Code login » : on installe Claude Code s'il manque, on ouvre sa
 * connexion (navigateur), puis on la declare au cerveau. Tout se passe dans une
 * fenetre visible, que l'utilisateur suit ; rien n'est fait dans son dos.
 */
export async function connectClaude(exe: string): Promise<void> {
  const script = join(DATA, "Jarvis", "connecter-claude.cmd")
  const claude = join(homedir(), ".local", "bin", "claude.exe")
  await mkdir(join(DATA, "Jarvis"), { recursive: true })
  await writeFile(
    script,
    [
      "@echo off",
      "chcp 65001 >nul",
      "title JARVIS - connexion de votre abonnement Claude",
      "echo.",
      "echo  Connexion de votre abonnement Claude a JARVIS.",
      "echo  Une page va s'ouvrir dans votre navigateur : connectez-vous, puis revenez ici.",
      "echo.",
      `if not exist "${claude}" (`,
      "  echo  Installation de Claude Code...",
      '  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"',
      ")",
      `if not exist "${claude}" (`,
      "  echo  Installation de Claude Code impossible. Reessayez plus tard.",
      "  pause",
      "  exit /b 1",
      ")",
      `"${claude}" auth login`,
      "if errorlevel 1 (",
      "  echo  Connexion annulee ou refusee.",
      "  pause",
      "  exit /b 1",
      ")",
      `"${exe}" auth login claude-agent --method claude-login`,
      `"${exe}" reload`,
      "echo.",
      "echo  C'est fait. JARVIS utilisera Claude a partir de maintenant. Vous pouvez fermer cette fenetre.",
      "pause"
    ].join("\r\n"),
    "utf8"
  )
  // `start` ouvre une vraie fenetre : la connexion est interactive.
  execFile("cmd.exe", ["/c", "start", "", script], { windowsHide: false }, () => {})
}

/**
 * Prepare le cerveau : installation si besoin, puis serveur de fond.
 * Non bloquant pour le reste de l'app : renvoie l'exe pret, ou null si indisponible.
 */
export async function ensureBrain(progress?: Progress): Promise<string | null> {
  const exe = await ensureBrainInstalled(progress)
  if (!exe) return null
  progress?.("Démarrage du cerveau...")
  await startBrainService(exe)
  return exe
}
