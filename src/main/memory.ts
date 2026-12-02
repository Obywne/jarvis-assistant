import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { fr } from "./fr"

/**
 * Memoire de JARVIS : ce que monsieur lui demande de retenir. Stockee
 * uniquement sur ce PC (%LOCALAPPDATA%\Jarvis\memory.json), jamais sur GitHub.
 */
const FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "memory.json")

type Note = { text: string; at: number }

let notes: Note[] | null = null

async function load(): Promise<Note[]> {
  if (notes) return notes
  try {
    const parsed = JSON.parse((await readFile(FILE, "utf8")).replace(/^﻿/, ""))
    notes = Array.isArray(parsed) ? parsed.filter((n) => typeof n?.text === "string") : []
  } catch {
    notes = []
  }
  return notes
}

async function save() {
  await mkdir(join(FILE, ".."), { recursive: true })
  await writeFile(FILE, JSON.stringify(notes ?? [], null, 2), "utf8")
}

const STOP = new Set(
  "le la les l un une des du de d au aux a à et ou est sont c ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos je j tu il elle on nous vous ils elles me m te t se s y en que qu qui quoi quel quelle quels quelles où ou dans sur sous avec pour par pas ne n plus moi toi lui leur leurs quand comment pourquoi combien est-ce estce ai as avait avais été etre être fait faire dit dis rappelle rappelles souviens sais savoir range rangé rangée rangés mis mise trouve trouver jarvis monsieur stp".split(
    " "
  )
)

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")

function tokens(text: string): string[] {
  return normalize(text)
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(?:es|s|x|e)$/, "") : w))
}

export const REMEMBER = /^(?:retiens|souviens[-\s]toi|m[ée]morise|rappelle[-\s]toi|garde\s+en\s+t[eê]te|note\s+(?:bien\s+)?dans\s+ta\s+m[ée]moire)\s+(?:bien\s+)?(?:que\s+|qu['’]\s*)?(.{4,})$/i
export const FORGET = /^oublie\s+(?:ce\s+que\s+tu\s+sais\s+sur\s+|tout\s+(?:ce\s+qui\s+concerne\s+|sur\s+)|que\s+|qu['’]\s*)?(.{3,})$/i
export const LIST = fr(/qu['’]est[-\s]ce\s+que\s+tu\s+(?:as\s+retenu|sais\s+(?:de|sur)\s+moi|te\s+rappelles)|\b(?:tes\s+souvenirs|ta\s+m[ée]moire)\b/i)

/** Passe du point de vue de monsieur a celui de JARVIS (« mon sac » devient « votre sac »). */
function voice(text: string): string {
  return text
    .replace(/\bje suis\b/gi, "vous êtes")
    .replace(/\bj['’]ai\b/gi, "vous avez")
    .replace(/\bje\b/gi, "vous")
    .replace(/\bmon\b|\bma\b/gi, "votre")
    .replace(/\bmes\b/gi, "vos")
    .replace(/\bmoi\b/gi, "vous")
}

export async function remember(text: string): Promise<string> {
  const list = await load()
  const clean = text.trim().replace(/[.!]+$/, "")
  list.push({ text: clean, at: Date.now() })
  await save()
  return `C'est noté, monsieur : ${voice(clean)}.`
}

export async function forget(subject: string): Promise<string> {
  const list = await load()
  const wanted = tokens(subject)
  const keep = list.filter((n) => !wanted.some((w) => tokens(n.text).includes(w)))
  const removed = list.length - keep.length
  notes = keep
  await save()
  return removed ? `J'ai oublié ${removed} note${removed > 1 ? "s" : ""} à ce sujet, monsieur.` : "Je n'avais rien retenu à ce sujet, monsieur."
}

export async function listMemory(): Promise<{ speech: string; items: string[] }> {
  const list = await load()
  if (!list.length) return { speech: "Je n'ai encore rien retenu, monsieur. Dites-moi « retiens que » suivi de ce que je dois garder.", items: [] }
  return {
    speech: `J'ai ${list.length} note${list.length > 1 ? "s" : ""} en mémoire, monsieur. Elles sont à l'écran.`,
    items: list.map((n) => `${new Date(n.at).toLocaleDateString("fr-FR")} : ${n.text}`)
  }
}

/**
 * Cherche une reponse dans la memoire. Prudent : il faut au moins deux mots
 * importants en commun, ou un mot long et rare, pour eviter les faux souvenirs.
 */
export async function recall(question: string): Promise<string | null> {
  const list = await load()
  if (!list.length) return null
  const asked = [...new Set(tokens(question))]
  if (!asked.length) return null
  let best: { note: Note; score: number; common: number } | null = null
  for (const note of list) {
    const words = new Set(tokens(note.text))
    const common = asked.filter((w) => words.has(w))
    const score = common.length / asked.length
    const strong = common.length >= 2 || (common.length === 1 && asked.length === 1 && common[0].length >= 6)
    if (strong && score >= 0.5 && (!best || score > best.score || (score === best.score && note.at > best.note.at))) {
      best = { note, score, common: common.length }
    }
  }
  return best ? `D'après mes notes, monsieur : ${voice(best.note.text)}.` : null
}

/** Une question, pas un ordre : on ne consulte la memoire que dans ce cas. */
export const isQuestion = (text: string) =>
  /\?\s*$/.test(text) || /^(?:o[uù]|c['’]est\s+quoi|quel(?:le)?s?|comment|qu['’]est[-\s]ce|combien|quand|tu\s+(?:sais|te\s+souviens))\b/i.test(text.trim())
