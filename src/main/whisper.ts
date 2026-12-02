import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

/**
 * Transcription précise d'une phrase via whisper.cpp (modèle base, ~1 s ici).
 * Le moteur vit dans %LOCALAPPDATA%\Jarvis\whisper (chemin sans accent).
 */
const ROOT = join(process.env.LOCALAPPDATA ?? "", "Jarvis", "whisper")
const EXE = join(ROOT, "whisper-cli.exe")

/** `fast` = base (~1 s, pour revérifier le mot d'éveil) ; `accurate` = small (~3-5 s, pour les commandes). */
const MODELS: Record<"fast" | "accurate", string[]> = {
  fast: [join(ROOT, "models", "ggml-base-q5_1.bin"), join(ROOT, "models", "ggml-small-q5_1.bin")],
  accurate: [join(ROOT, "models", "ggml-small-q5_1.bin"), join(ROOT, "models", "ggml-base-q5_1.bin")]
}

/**
 * Amorce de décodage : une simple liste de mots attendus. Elle oriente le
 * décodage (« météo » et non « métro ») sans être recrachée telle quelle -
 * une amorce en phrases complètes, elle, ressort mot pour mot sur du bruit.
 */
const PROMPT =
  "Jarvis, Bloc-notes, Explorateur, calculatrice, terminal, moniteur, météo, volume, veille, Chrome, musique, fichier, dossier, fenêtre."

/** Mots de l'amorce : sert à repérer une transcription qui n'est que son écho. */
const PROMPT_WORDS = new Set(
  PROMPT.toLowerCase()
    .split(/[^a-zàâçéèêëîïôûùüÿñæœ-]+/)
    .filter((w) => w.length > 3)
)

// Hallucinations classiques de Whisper sur du silence / bruit.
const JUNK = /amara\.org|sous-titr|merci d'avoir regard|abonnez-vous|^\W*$|^\[.*\]$|^\(.*\)$/i

/** Rejette une sortie qui n'est qu'une répétition de l'amorce (≥ 4 mots, tous issus d'elle). */
function isPromptEcho(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^a-zàâçéèêëîïôûùüÿñæœ-]+/)
    .filter((w) => w.length > 3)
  if (words.length < 4) return false
  return words.every((w) => PROMPT_WORDS.has(w))
}

export function whisperAvailable(): boolean {
  return existsSync(EXE) && MODELS.fast.some((m) => existsSync(m))
}

export function transcribe(wav: string, duration = 5, quality: "fast" | "accurate" = "fast"): Promise<string> {
  const model = MODELS[quality].find((m) => existsSync(m))
  if (!model || !existsSync(EXE) || !existsSync(wav)) return Promise.resolve("")

  // Contexte audio réduit à la durée réelle (+ marge) : 3 à 10× plus rapide.
  const ctx = Math.min(1500, Math.max(320, Math.ceil(((duration + 1.5) * 50) / 64) * 64))

  return new Promise((resolve) => {
    execFile(
      EXE,
      [
        "-m", model,
        "-f", wav,
        "-l", "fr",
        "-t", "4",
        "-nt",
        "-ac", String(ctx),
        "-bs", "1",
        "-bo", "1",
        // Oriente le décodage vers le vocabulaire réellement utilisé ici.
        "--prompt", PROMPT,
        "-sns",
        "-mc", "64"
      ],
      { windowsHide: true, timeout: 20_000, cwd: ROOT, encoding: "utf8" },
      (error, stdout) => {
        if (error) return resolve("")
        const text = stdout.replace(/\s+/g, " ").replace(/^[-–]\s*/, "").trim()
        // Charabia : caractères non latins ou bien plus de texte que de parole possible.
        const alien = /[^\u0000-ɏ‘-‟…«»€\s]/.test(text)
        const tooLong = text.length > (duration + 2) * 28
        resolve(JUNK.test(text) || alien || tooLong || isPromptEcho(text) ? "" : text)
      }
    )
  })
}
