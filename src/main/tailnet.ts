import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { signedBy } from "./verify"

/**
 * Tailscale, pour acceder a JARVIS de partout sans rien exposer sur internet.
 *
 * JARVIS ne l'embarque pas : il accompagne l'utilisateur. Ce module dit ou il en
 * est (pas installe, pas connecte, pret), lance l'installateur officiel apres
 * avoir verifie sa signature, et ouvre la page de connexion.
 */

const PROGRAM_FILES = process.env.ProgramFiles ?? "C:\\Program Files"
/** Dossier de Tailscale ; JARVIS_TAILSCALE_DIR pour une installation ailleurs que l'emplacement habituel. */
const DIR = process.env.JARVIS_TAILSCALE_DIR || join(PROGRAM_FILES, "Tailscale")
const CLI = join(DIR, "tailscale.exe")
const APP = join(DIR, "tailscale-ipn.exe")
const INSTALLER = "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe"

export type TailnetState =
  /** Tailscale n'est pas sur ce PC. */
  | { step: "absent" }
  /** Installe, mais pas connecte a un compte (ou arrete). `authUrl` : page de connexion, si elle est connue. */
  | { step: "login"; authUrl: string | null }
  /** Connecte : `ip` est l'adresse de ce PC sur le reseau prive, `devices` le nombre d'autres appareils du compte. */
  | { step: "ready"; ip: string; devices: number }

function run(cmd: string, args: string[], timeout: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout || stderr || "") })
    )
  })
}

/** Ou en est Tailscale sur ce PC. Lecture seule. */
export async function tailnetState(): Promise<TailnetState> {
  if (!existsSync(CLI)) return { step: "absent" }
  const res = await run(CLI, ["status", "--json"], 8000)
  try {
    const status = JSON.parse(res.out) as {
      BackendState?: string
      AuthURL?: string
      Self?: { TailscaleIPs?: string[] }
      Peer?: Record<string, unknown>
    }
    const ip = (status.Self?.TailscaleIPs ?? []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a))
    if (status.BackendState === "Running" && ip) return { step: "ready", ip, devices: Object.keys(status.Peer ?? {}).length }
    return { step: "login", authUrl: status.AuthURL || null }
  } catch {
    // Installe mais le service ne repond pas : meme remede, ouvrir Tailscale et se connecter.
    return { step: "login", authUrl: null }
  }
}

/**
 * Telecharge l'installateur officiel de Tailscale et le lance, apres avoir
 * verifie qu'il est bien signe par Tailscale. Windows demandera a l'utilisateur
 * de confirmer : rien n'est installe dans son dos.
 */
export async function installTailnet(): Promise<{ ok: boolean; error?: string }> {
  const setup = join(tmpdir(), "jarvis-tailscale-setup.exe")
  await rm(setup, { force: true }).catch(() => {})
  const dl = await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${INSTALLER}' -OutFile '${setup}' -UseBasicParsing`],
    300_000
  )
  if (!dl.ok || !existsSync(setup)) return { ok: false, error: "Téléchargement impossible. Vérifiez la connexion internet." }
  if (!(await signedBy(setup, "Tailscale Inc."))) {
    await rm(setup, { force: true }).catch(() => {})
    return { ok: false, error: "Le fichier téléchargé n'est pas signé par Tailscale : il a été refusé." }
  }
  // L'installateur s'affiche et demande lui-meme les droits necessaires.
  execFile("cmd.exe", ["/c", "start", "", setup], { windowsHide: true }, () => {})
  return { ok: true }
}

/**
 * Lance la connexion a un compte Tailscale et renvoie la page a ouvrir dans le
 * navigateur (creation de compte ou connexion). A defaut, l'application Tailscale
 * est ouverte : elle propose la meme chose depuis son icone.
 */
export async function loginTailnet(): Promise<string | null> {
  if (!existsSync(CLI)) return null
  // `up` attend la connexion : on le laisse tourner en fond et on lit l'adresse qu'il publie.
  execFile(CLI, ["up"], { windowsHide: true, timeout: 600_000 }, () => {})
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const state = await tailnetState()
    if (state.step === "ready") return null
    if (state.step === "login" && state.authUrl) return state.authUrl
  }
  if (existsSync(APP)) execFile(APP, [], { windowsHide: false }, () => {})
  return null
}
