import { spawn } from "node:child_process"
import { mkdir, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { app } from "electron"

/**
 * Reconnaissance vocale 100 % locale via whisper.cpp (binaire + modèle GGML).
 * Aucun appel réseau, aucune clé, aucun cloud.
 */

const SAMPLE_RATE = 16_000
const TIMEOUT = 60_000

function vendorDir(): string {
  return process.env.JARVIS_WHISPER_DIR ?? join(app.getAppPath(), "vendor", "whisper")
}

function binaryPath(): string {
  return process.env.JARVIS_WHISPER_BIN ?? join(vendorDir(), "whisper-cli.exe")
}

function modelPath(): string {
  return process.env.JARVIS_WHISPER_MODEL ?? join(vendorDir(), "models", "ggml-small-q5_1.bin")
}

function encodeWav(pcm: Float32Array, rate: number): Buffer {
  const dataLength = pcm.length * 2
  const buffer = Buffer.alloc(44 + dataLength)

  buffer.write("RIFF", 0)
  buffer.writeUInt32LE(36 + dataLength, 4)
  buffer.write("WAVE", 8)
  buffer.write("fmt ", 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write("data", 36)
  buffer.writeUInt32LE(dataLength, 40)

  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i]))
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2)
  }
  return buffer
}

function clean(text: string): string {
  return text
    .replace(/\[[\d:.]+\s*-->\s*[\d:.]+\]\s*/g, "")
    .replace(/\[(BLANK_AUDIO|SILENCE|MUSIC|RIRE|APPLAUDISSEMENTS?)\]/gi, "")
    .replace(/\((musique|rires?|applaudissements?)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
}

let queue: Promise<unknown> = Promise.resolve()

async function run(pcm: Float32Array): Promise<string> {
  if (!pcm.length) return ""

  await mkdir(join(tmpdir(), "jarvis-stt"), { recursive: true })
  const file = join(
    tmpdir(),
    "jarvis-stt",
    `capture-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`
  )

  try {
    await writeFile(file, encodeWav(pcm, SAMPLE_RATE))

    const args = [
      "-m",
      modelPath(),
      "-f",
      file,
      "-l",
      "fr",
      "-t",
      String(Math.max(2, Math.min(8, require("node:os").cpus().length - 1))),
      "-nt",
      "-np"
    ]

    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(binaryPath(), args, { windowsHide: true })
      let stdout = ""
      let stderr = ""
      let done = false

      const timer = setTimeout(() => {
        if (done) return
        done = true
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        reject(new Error("whisper: délai dépassé"))
      }, TIMEOUT)

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8")
      })
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8")
      })
      child.on("error", (error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        reject(error)
      })
      child.on("close", (code) => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (code === 0) resolve(stdout)
        else reject(new Error(`whisper: code ${code} ${stderr.slice(-400)}`))
      })
    })

    return clean(output)
  } finally {
    unlink(file).catch(() => {})
  }
}

/** Transcrit un buffer PCM mono 16 kHz. Les appels sont sérialisés. */
export function transcribe(pcm: Float32Array): Promise<string> {
  const next = queue.then(() => run(pcm)).catch((error) => {
    console.error("[jarvis] stt:", error)
    return ""
  })
  queue = next
  return next
}

/** Vérifie que le binaire et le modèle sont présents. */
export function sttStatus(): { ready: boolean; bin: string; model: string } {
  const { existsSync } = require("node:fs") as typeof import("node:fs")
  const bin = binaryPath()
  const model = modelPath()
  return { ready: existsSync(bin) && existsSync(model), bin, model }
}
