import { execFile } from "node:child_process"
import { existsSync, statSync } from "node:fs"
import { copyFile, mkdir, readdir, rm } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { matches, signedByMicrosoft } from "./verify"

/**
 * Prerequis de JARVIS, hors cerveau (voir brain.ts) : tout ce qu'il faut sur un
 * PC neuf pour que l'ecoute vocale marche, installe ou verifie par l'assistant
 * de premier demarrage. Rien ne demande a l'utilisateur d'installer un outil
 * lui-meme.
 *
 *  - L'oreille : whisper.cpp (programme officiel pour Windows) et son modele,
 *    ranges la ou whisper.ts les attend.
 *  - Les bibliotheques Visual C++ dont ce programme peut avoir besoin.
 *  - La reconnaissance vocale de Windows en francais (mot d'activation).
 */

const DATA = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
const SYSTEM32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32")

/** Memes chemins que whisper.ts. */
const WHISPER_DIR = join(DATA, "Jarvis", "whisper")
const WHISPER_EXE = join(WHISPER_DIR, "whisper-cli.exe")
const MODEL_DIR = join(WHISPER_DIR, "models")

/** Version figee du programme, et modele « rapide » utilise pour les commandes. */
const WHISPER_ZIP = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip"
const MODEL_NAME = "ggml-base-q5_1.bin"
const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`
const MODEL_BYTES = 59_707_625
/** Empreintes publiees par GitHub (programme) et Hugging Face (modele) : tout autre fichier est refuse. */
const WHISPER_ZIP_DIGEST = "sha256:ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b"
const MODEL_DIGEST = "sha256:422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"
const VC_REDIST = "https://aka.ms/vs/17/release/vc_redist.x64.exe"

export type Step = (message: string, percent: number | null) => void

function run(cmd: string, args: string[], timeout: number): Promise<{ ok: boolean; out: string; code: number | null }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({
        ok: !error,
        out: String(stdout || stderr || "").trim(),
        code: error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code?: number }).code ?? null) : null) : 0
      })
    )
  })
}

const ps = (script: string, timeout = 900_000) =>
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], timeout)

/** Telecharge un fichier ; `onSize` recoit la taille deja recue, deux fois par seconde. */
async function download(url: string, dest: string, onSize?: (bytes: number) => void): Promise<boolean> {
  await rm(dest, { force: true }).catch(() => {})
  const timer = onSize
    ? setInterval(() => {
        try {
          onSize(statSync(dest).size)
        } catch {
          /* pas encore cree */
        }
      }, 500)
    : null
  try {
    const res = await ps(`$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${dest}' -UseBasicParsing`)
    return res.ok && existsSync(dest) && statSync(dest).size > 0
  } finally {
    if (timer) clearInterval(timer)
  }
}

/** Dossier (a n'importe quelle profondeur) qui contient un fichier donne. */
async function folderOf(dir: string, file: string): Promise<string | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    if (entries.some((e) => e.isFile() && e.name.toLowerCase() === file)) return dir
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = await folderOf(join(dir, entry.name), file)
      if (found) return found
    }
  } catch {
    /* dossier absent */
  }
  return null
}

/** L'oreille est-elle deja en place (programme et modele) ? */
export function earsReady(): boolean {
  return existsSync(WHISPER_EXE) && existsSync(join(MODEL_DIR, MODEL_NAME))
}

/** Le programme demarre-t-il ? Faux s'il manque des bibliotheques Visual C++. */
async function whisperStarts(): Promise<boolean> {
  const res = await run(WHISPER_EXE, ["--help"], 20_000)
  return /usage/i.test(res.out)
}

/**
 * Installe les bibliotheques Visual C++ de Microsoft (programme officiel). Windows
 * demande une confirmation a l'utilisateur : rien n'est fait dans son dos.
 */
async function installVcRuntime(step: Step): Promise<boolean> {
  step("Installation d'un composant Microsoft (Windows vous demandera de confirmer)...", null)
  const setup = join(tmpdir(), "jarvis-vc_redist.x64.exe")
  if (!(await download(VC_REDIST, setup))) return false
  // Jamais lance avec des droits eleves sans signature Microsoft valide.
  if (!(await signedByMicrosoft(setup))) {
    await rm(setup, { force: true }).catch(() => {})
    return false
  }
  // Start-Process -Verb RunAs : elevation par l'invite habituelle de Windows.
  const res = await ps(
    `$p = Start-Process -FilePath '${setup}' -ArgumentList '/install','/quiet','/norestart' -Verb RunAs -Wait -PassThru; $p.ExitCode`,
    600_000
  )
  await rm(setup, { force: true }).catch(() => {})
  // 0 : installe ; 1638 : une version plus recente est deja la ; 3010 : redemarrage conseille.
  return res.ok && /^(0|1638|3010)$/.test(res.out.split(/\s+/).pop() ?? "")
}

/**
 * Installe l'oreille de JARVIS si elle manque. Idempotent ; reprend ce qui
 * manque seulement (programme, modele). Renvoie vrai si l'ecoute est prete.
 */
export async function ensureEars(step: Step): Promise<boolean> {
  await mkdir(MODEL_DIR, { recursive: true })

  if (!existsSync(WHISPER_EXE)) {
    step("Téléchargement de la reconnaissance de la parole...", null)
    const zip = join(WHISPER_DIR, "whisper.zip")
    const unpack = join(WHISPER_DIR, "_tmp")
    await rm(unpack, { recursive: true, force: true }).catch(() => {})
    await mkdir(unpack, { recursive: true })
    if (!(await download(WHISPER_ZIP, zip))) return false
    if (!(await matches(zip, WHISPER_ZIP_DIGEST))) {
      await rm(zip, { force: true }).catch(() => {})
      await rm(unpack, { recursive: true, force: true }).catch(() => {})
      return false
    }
    // tar.exe (fourni avec Windows 10 et 11) lit aussi les archives zip.
    const untar = await run(join(SYSTEM32, "tar.exe"), ["-xf", zip, "-C", unpack], 120_000)
    await rm(zip, { force: true }).catch(() => {})
    const source = untar.ok ? await folderOf(unpack, "whisper-cli.exe") : null
    if (!source) {
      await rm(unpack, { recursive: true, force: true }).catch(() => {})
      return false
    }
    // Le programme et ses bibliotheques, cote a cote, la ou whisper.ts les cherche.
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.isFile()) await copyFile(join(source, entry.name), join(WHISPER_DIR, entry.name))
    }
    await rm(unpack, { recursive: true, force: true }).catch(() => {})
  }

  const model = join(MODEL_DIR, MODEL_NAME)
  if (!existsSync(model) || statSync(model).size !== MODEL_BYTES) {
    const part = `${model}.part`
    step("Téléchargement du modèle de reconnaissance de la parole (60 Mo)...", 0)
    const ok = await download(MODEL_URL, part, (bytes) =>
      step("Téléchargement du modèle de reconnaissance de la parole (60 Mo)...", Math.min(99, Math.round((bytes / MODEL_BYTES) * 100)))
    )
    if (!ok || !(await matches(part, MODEL_DIGEST))) {
      await rm(part, { force: true }).catch(() => {})
      return false
    }
    await rm(model, { force: true }).catch(() => {})
    await copyFile(part, model)
    await rm(part, { force: true }).catch(() => {})
  }

  if (!(await whisperStarts())) {
    if (!(await installVcRuntime(step))) return false
    if (!(await whisperStarts())) return false
  }
  return earsReady()
}

/**
 * La reconnaissance vocale de Windows connait-elle le francais ? JARVIS s'en
 * sert pour entendre son nom. Elle vient avec la langue francaise de Windows.
 */
export async function frenchRecognizer(): Promise<boolean> {
  const res = await ps(
    "Add-Type -AssemblyName System.Speech; ([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object { $_.Culture.Name -eq 'fr-FR' } | Measure-Object).Count",
    30_000
  )
  return res.ok && Number.parseInt(res.out, 10) > 0
}
