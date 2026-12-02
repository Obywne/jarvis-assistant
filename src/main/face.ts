import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { fr } from "./fr"

/**
 * Reconnaissance du visage de monsieur. Seules les empreintes (vecteurs de
 * 128 nombres) sont conservees, sur ce PC uniquement : aucune photo, rien en
 * ligne. Les modeles d'analyse sont lus depuis la bibliotheque installee.
 */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "face.json")
const MODELS = ["tiny_face_detector", "face_landmark_68_tiny", "face_recognition"] as const

export const ENROLL = fr(/\b(?:apprends|enregistre|m[ée]morise|retiens|scanne)\b.{0,15}\b(?:mon|ma)\s+(?:visage|t[eê]te|figure)\b/i)
export const FORGET_FACE = fr(/\b(?:oublie|efface|supprime)\b.{0,15}\b(?:mon|ma)\s+(?:visage|t[eê]te|figure)\b/i)

export async function faceModel(root: string, name: string): Promise<{ manifest: unknown; bin: ArrayBuffer } | null> {
  if (!(MODELS as readonly string[]).includes(name)) return null
  const dir = join(root, "node_modules", "@vladmandic", "face-api", "model")
  try {
    const manifest = JSON.parse(await readFile(join(dir, `${name}_model-weights_manifest.json`), "utf8"))
    const bin = await readFile(join(dir, `${name}_model.bin`))
    return { manifest, bin: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) }
  } catch {
    return null
  }
}

export async function loadFaces(): Promise<number[][] | null> {
  try {
    const parsed = JSON.parse(await readFile(FILE, "utf8"))
    return Array.isArray(parsed?.descriptors) && parsed.descriptors.length ? parsed.descriptors : null
  } catch {
    return null
  }
}

export async function saveFaces(descriptors: number[][]): Promise<string> {
  const valid = descriptors.filter((d) => Array.isArray(d) && d.length === 128 && d.every((x) => Number.isFinite(x)))
  if (valid.length < 3) return "Je n'ai pas assez bien vu votre visage, monsieur. Placez-vous face a la camera, bien eclaire, et recommencez."
  await mkdir(join(FILE, ".."), { recursive: true })
  await writeFile(FILE, JSON.stringify({ descriptors: valid, at: Date.now() }), "utf8")
  return `Votre visage est enregistre, monsieur (${valid.length} prises de vue). La sentinelle vous reconnaitra desormais.`
}

export async function forgetFaces(): Promise<string> {
  await unlink(FILE).catch(() => {})
  return "Votre empreinte faciale est effacee de ce PC, monsieur."
}
