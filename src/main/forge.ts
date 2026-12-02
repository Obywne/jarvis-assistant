import { randomBytes } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ForgeJob, ForgeMode, JarvisEvent } from "../shared/types"
import { notify } from "./notify"
import { agentFetch } from "./remote"

/**
 * Atelier : JARVIS fait travailler les modeles d'IA du PC fixe (ComfyUI, via
 * l'agent). Images Flux, photo transformee en gardant le visage (PuLID),
 * video Wan 2.2. Les travaux sont mis en file derriere ceux de monsieur,
 * jamais a leur place. Les creations sont rangees dans Images\JARVIS Creations.
 */
export const FORGE_DIR = join(homedir(), "Pictures", "JARVIS Creations")
const INDEX = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "creations.json")

let emit: (event: JarvisEvent) => void = () => {}
export function setForgeEmitter(fn: (event: JarvisEvent) => void) {
  emit = fn
}

/* ------------------------------------------------------------------ index */

let jobs: ForgeJob[] | null = null

async function load(): Promise<ForgeJob[]> {
  if (jobs) return jobs
  try {
    const parsed = JSON.parse((await readFile(INDEX, "utf8")).replace(/^﻿/, ""))
    jobs = Array.isArray(parsed) ? parsed : []
  } catch {
    jobs = []
  }
  // Travaux interrompus par un redemarrage de JARVIS.
  for (const j of jobs) if (j.status === "queued" || j.status === "running") Object.assign(j, { status: "error", error: "interrompu par un redemarrage" })
  return jobs
}

async function save() {
  if (!jobs) return
  jobs = jobs.slice(-200)
  await mkdir(join(INDEX, ".."), { recursive: true })
  await writeFile(INDEX, JSON.stringify(jobs, null, 1), "utf8")
}

export async function forgeList(): Promise<ForgeJob[]> {
  return [...(await load())].reverse()
}

/** Derniere creation reussie (pour « anime-la », « refais-la »...). */
export async function lastCreation(): Promise<ForgeJob | null> {
  return (await forgeList()).find((j) => j.status === "done" && j.result) ?? null
}

const SAFE_ID = /^c-\d{8}-\d{6}-[0-9a-f]{4}$/

export async function forgeFile(id: string, source = false): Promise<{ path: string; mime: string } | null> {
  if (!SAFE_ID.test(id)) return null
  const job = (await load()).find((j) => j.id === id)
  if (!job) return null
  if (source) {
    if (!job.hasSource) return null
    return { path: join(FORGE_DIR, `${id}-source.jpg`), mime: "image/jpeg" }
  }
  if (!job.result) return null
  const ext = job.result.ext
  return { path: join(FORGE_DIR, `${id}.${ext}`), mime: ext === "mp4" ? "video/mp4" : ext === "webp" ? "image/webp" : "image/png" }
}

/* ------------------------------------------------------------------ images */

/** Dimensions d'un JPEG, PNG ou WebP, sans dependance. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16)
    if (chunk === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (chunk === "VP8L") {
      const b = buf.readUInt32LE(21)
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
    }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null
      const marker = buf[i + 1]
      const len = buf.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
      }
      i += 2 + len
    }
  }
  return null
}

const imageExt = (buf: Buffer) =>
  buf[0] === 0xff && buf[1] === 0xd8 ? "jpg" : buf.readUInt32BE(0) === 0x89504e47 ? "png" : buf.toString("ascii", 8, 12) === "WEBP" ? "webp" : null

/** Format d'image proche de celui de la photo, autour d'un megapixel, multiple de 64. */
function fit(size: { width: number; height: number } | null): { width: number; height: number } {
  if (!size) return { width: 1024, height: 1024 }
  const ratio = Math.min(2, Math.max(0.5, size.width / size.height))
  const height = Math.sqrt(1024 * 1024 / ratio)
  const round = (v: number) => Math.max(512, Math.round(v / 64) * 64)
  return { width: round(height * ratio), height: round(height) }
}

/** Formats natifs de Wan 2.2 (480p) selon l'orientation. */
function videoSize(size: { width: number; height: number } | null) {
  const ratio = size ? size.width / size.height : 16 / 9
  if (ratio > 1.2) return { width: 832, height: 480 }
  if (ratio < 0.83) return { width: 480, height: 832 }
  return { width: 640, height: 640 }
}

/* ------------------------------------------------------------------ graphes ComfyUI */

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
const seed = () => Math.floor(Math.random() * 2 ** 31)

function fluxBase(prompt: string): Graph {
  return {
    "1": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "flux1-schnell-Q4_K_S.gguf" } },
    "2": { class_type: "DualCLIPLoader", inputs: { clip_name1: "clip_l.safetensors", clip_name2: "t5xxl_fp8_e4m3fn_scaled.safetensors", type: "flux" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: "flux_ae.safetensors" } },
    "4": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: prompt } },
    "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } }
  }
}

function fluxFinish(g: Graph, model: [string, number], latent: [string, number], denoise: number, prefix: string): Graph {
  g["7"] = {
    class_type: "KSampler",
    inputs: { model, seed: seed(), steps: 4, cfg: 1, sampler_name: "euler", scheduler: "simple", positive: ["4", 0], negative: ["5", 0], latent_image: latent, denoise }
  }
  g["8"] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } }
  g["9"] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } }
  return g
}

function imageGraph(prompt: string, size: { width: number; height: number }, prefix: string): Graph {
  const g = fluxBase(prompt)
  g["6"] = { class_type: "EmptySD3LatentImage", inputs: { ...size, batch_size: 1 } }
  return fluxFinish(g, ["1", 0], ["6", 0], 1, prefix)
}

/** Photo transformee en conservant le visage (PuLID). */
function faceGraph(prompt: string, source: string, size: { width: number; height: number }, prefix: string): Graph {
  const g = fluxBase(prompt)
  g["6"] = { class_type: "EmptySD3LatentImage", inputs: { ...size, batch_size: 1 } }
  g["20"] = { class_type: "PulidFluxModelLoader", inputs: { pulid_file: "pulid_flux_v0.9.1.safetensors" } }
  g["21"] = { class_type: "PulidFluxEvaClipLoader", inputs: {} }
  g["22"] = { class_type: "PulidFluxInsightFaceLoader", inputs: { provider: "CUDA" } }
  g["23"] = { class_type: "LoadImage", inputs: { image: source } }
  g["24"] = {
    class_type: "ApplyPulidFlux",
    inputs: { model: ["1", 0], pulid_flux: ["20", 0], eva_clip: ["21", 0], face_analysis: ["22", 0], image: ["23", 0], weight: 1, start_at: 0, end_at: 1 }
  }
  return fluxFinish(g, ["24", 0], ["6", 0], 1, prefix)
}

/** Photo reinterpretee (objet, animal, decor, style) : image vers image. */
function retouchGraph(prompt: string, source: string, size: { width: number; height: number }, prefix: string): Graph {
  const g = fluxBase(prompt)
  g["23"] = { class_type: "LoadImage", inputs: { image: source } }
  g["25"] = { class_type: "ImageScale", inputs: { image: ["23", 0], upscale_method: "lanczos", ...size, crop: "center" } }
  g["26"] = { class_type: "VAEEncode", inputs: { pixels: ["25", 0], vae: ["3", 0] } }
  return fluxFinish(g, ["1", 0], ["26", 0], 0.78, prefix)
}

/** Image vers video, Wan 2.2 14B en 4 etapes (meme reglage que le workflow de monsieur). */
function videoGraph(prompt: string, source: string, size: { width: number; height: number }, prefix: string): Graph {
  const s = seed()
  const sampler = (model: string, latent: [string, number], start: number, end: number, noise: boolean, leftover: boolean) => ({
    class_type: "KSamplerAdvanced",
    inputs: {
      model: [model, 0], positive: ["14", 0], negative: ["14", 1], latent_image: latent,
      add_noise: noise ? "enable" : "disable", noise_seed: s, steps: 4, cfg: 1, sampler_name: "euler", scheduler: "simple",
      start_at_step: start, end_at_step: end, return_with_leftover_noise: leftover ? "enable" : "disable"
    }
  })
  return {
    "1": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf" } },
    "2": { class_type: "LoraLoaderModelOnly", inputs: { model: ["1", 0], lora_name: "wan22_i2v_seko_4step_high_noise.safetensors", strength_model: 1 } },
    "3": { class_type: "ModelSamplingSD3", inputs: { model: ["2", 0], shift: 5 } },
    "4": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf" } },
    "5": { class_type: "LoraLoaderModelOnly", inputs: { model: ["4", 0], lora_name: "wan22_i2v_seko_4step_low_noise.safetensors", strength_model: 1 } },
    "6": { class_type: "ModelSamplingSD3", inputs: { model: ["5", 0], shift: 5 } },
    "7": { class_type: "CLIPLoader", inputs: { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } },
    "8": { class_type: "CLIPTextEncode", inputs: { clip: ["7", 0], text: prompt } },
    "9": { class_type: "CLIPTextEncode", inputs: { clip: ["7", 0], text: "blurry, low quality, jpeg artifacts, watermark, static image, deformed, flickering, text, subtitles" } },
    "10": { class_type: "CLIPVisionLoader", inputs: { clip_name: "clip_vision_h.safetensors" } },
    "11": { class_type: "LoadImage", inputs: { image: source } },
    "12": { class_type: "CLIPVisionEncode", inputs: { clip_vision: ["10", 0], image: ["11", 0], crop: "none" } },
    "13": { class_type: "VAELoader", inputs: { vae_name: "wan_2.1_vae.safetensors" } },
    "14": {
      class_type: "WanImageToVideo",
      inputs: { positive: ["8", 0], negative: ["9", 0], vae: ["13", 0], clip_vision_output: ["12", 0], start_image: ["11", 0], ...size, length: 81, batch_size: 1 }
    },
    "15": sampler("3", ["14", 2], 0, 2, true, true),
    "16": sampler("6", ["15", 0], 2, 4, false, false),
    "17": { class_type: "VAEDecode", inputs: { samples: ["16", 0], vae: ["13", 0] } },
    "18": { class_type: "CreateVideo", inputs: { images: ["17", 0], fps: 16 } },
    "19": { class_type: "SaveVideo", inputs: { video: ["18", 0], filename_prefix: prefix, format: "mp4", "format.codec": "h264" } }
  }
}

/* ------------------------------------------------------------------ progression */

const STAGES: Record<string, [string, number]> = {
  UnetLoaderGGUF: ["CHARGEMENT DES MODELES", 2],
  DualCLIPLoader: ["CHARGEMENT DES MODELES", 1],
  CLIPLoader: ["CHARGEMENT DES MODELES", 1],
  VAELoader: ["CHARGEMENT DES MODELES", 0.5],
  CLIPVisionLoader: ["CHARGEMENT DES MODELES", 0.5],
  LoraLoaderModelOnly: ["CHARGEMENT DES MODELES", 0.5],
  PulidFluxModelLoader: ["CHARGEMENT DES MODELES", 0.5],
  PulidFluxEvaClipLoader: ["CHARGEMENT DES MODELES", 1],
  PulidFluxInsightFaceLoader: ["CHARGEMENT DES MODELES", 0.5],
  LoadImage: ["LECTURE DE LA PHOTO", 0.2],
  ImageScale: ["LECTURE DE LA PHOTO", 0.2],
  VAEEncode: ["ANALYSE DE L'IMAGE", 0.5],
  CLIPTextEncode: ["LECTURE DE LA CONSIGNE", 1],
  CLIPVisionEncode: ["ANALYSE DE L'IMAGE", 1],
  ApplyPulidFlux: ["EMPREINTE DU VISAGE", 3],
  WanImageToVideo: ["PREPARATION DE LA SCENE", 2],
  KSampler: ["SYNTHESE", 12],
  KSamplerAdvanced: ["SYNTHESE DU MOUVEMENT", 30],
  VAEDecode: ["RENDU", 3],
  CreateVideo: ["MONTAGE", 1],
  SaveVideo: ["FINALISATION", 1],
  SaveImage: ["FINALISATION", 0.5]
}

type AgentJob = {
  state: "queued" | "running" | "done" | "error" | "unknown"
  node: string | null
  value: number
  max: number
  done: string[]
  error: string | null
  ahead: number
  outputs: { filename: string; subfolder: string; type: string }[]
}

function measure(graph: Graph, j: AgentJob): { fraction: number; stage: string } {
  let total = 0
  let reached = 0
  const done = new Set(j.done)
  for (const [id, node] of Object.entries(graph)) {
    const w = (STAGES[node.class_type] ?? ["", 0.3])[1] * (node.class_type === "VAEDecode" && graph["14"] ? 3 : 1)
    total += w
    if (done.has(id)) reached += w
    else if (id === j.node && j.max > 0) reached += (w * j.value) / j.max
  }
  const current = j.node ? graph[j.node] : undefined
  let stage = current ? (STAGES[current.class_type] ?? ["TRAITEMENT"])[0] : j.state === "queued" ? "EN FILE D'ATTENTE" : "INITIALISATION"
  if (current?.class_type === "KSamplerAdvanced") stage = j.node === "15" ? "SYNTHESE DU MOUVEMENT" : "AFFINAGE DES DETAILS"
  return { fraction: total ? reached / total : 0, stage }
}

/* ------------------------------------------------------------------ execution */

const publish = (job: ForgeJob) => emit({ type: "forge", job: { ...job } })

async function upload(data: Buffer, name: string): Promise<string> {
  const res = await agentFetch(`/comfy/upload?name=${encodeURIComponent(name)}`, { method: "POST", body: new Uint8Array(data) }, 90_000)
  if (!res?.ok) throw new Error("envoi de la photo au PC fixe impossible")
  const body = (await res.json()) as { name?: string; subfolder?: string }
  return body.subfolder ? `${body.subfolder}/${body.name}` : String(body.name)
}

/**
 * Lance un graphe et suit sa progression, projetee sur [from, to]. Renvoie le fichier produit.
 * Ne libere JAMAIS la memoire video de ComfyUI : sur cette version, le dechargement
 * force a fait planter le serveur.
 */
async function runGraph(job: ForgeJob, graph: Graph, from: number, to: number, limitMs: number): Promise<{ data: Buffer; ext: string }> {
  const res = await agentFetch("/comfy/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: graph }) }, 30_000)
  if (!res) throw new Error("le PC fixe ne repond pas")
  const answer = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string }; node_errors?: Record<string, { errors?: { message?: string; details?: string }[] }> }
  if (!res.ok || !answer.prompt_id) {
    const nodeError = Object.values(answer.node_errors ?? {})[0]?.errors?.[0]
    throw new Error(`ComfyUI refuse le travail : ${nodeError ? `${nodeError.message} ${nodeError.details ?? ""}`.trim() : answer.error?.message ?? res.status}`)
  }
  const started = Date.now()
  let best = from
  let last = ""
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000))
    if (Date.now() - started > limitMs) throw new Error("delai depasse sur le PC fixe")
    const poll = await agentFetch(`/comfy/job?id=${answer.prompt_id}`, {}, 15_000)
    if (!poll?.ok) continue
    const j = (await poll.json()) as AgentJob
    if (j.state === "error") throw new Error(j.error || "echec de la generation")
    if (j.state === "done" && j.outputs.length) {
      const file = j.outputs.find((o) => /\.(mp4|webm)$/i.test(o.filename)) ?? j.outputs[j.outputs.length - 1]
      const q = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })
      const view = await agentFetch(`/comfy/view?${q}`, {}, 180_000)
      if (!view?.ok) throw new Error("recuperation du resultat impossible")
      return { data: Buffer.from(await view.arrayBuffer()), ext: file.filename.split(".").pop()!.toLowerCase() }
    }
    const m = measure(graph, j)
    best = Math.max(best, from + (to - from) * Math.min(0.99, m.fraction))
    job.status = j.state === "queued" ? "queued" : "running"
    job.ahead = j.state === "queued" ? j.ahead : 0
    job.stage = j.state === "queued" ? "EN FILE D'ATTENTE" : m.stage
    job.progress = Math.round(best * 1000) / 1000
    const key = `${job.status}|${job.stage}|${job.progress}|${job.ahead}`
    if (key !== last) {
      last = key
      publish(job)
    }
  }
}

function newId() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  return `c-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(2).toString("hex")}`
}

export type ForgeRequest = {
  mode: ForgeMode
  /** Consigne pour le modele, en anglais. */
  prompt: string
  /** Consigne de monsieur, affichee. */
  label?: string
  source?: Buffer
  /** Creation existante a reprendre (identifiant ou « last »). */
  from?: string
}

export async function startForge(req: ForgeRequest): Promise<ForgeJob> {
  const list = await load()
  let source = req.source ?? null
  if (!source && req.from) {
    const base = req.from === "last" ? await lastCreation() : list.find((j) => j.id === req.from) ?? null
    if (!base?.result || base.result.kind !== "image") throw new Error("aucune image a reprendre")
    source = await readFile(join(FORGE_DIR, `${base.id}.${base.result.ext}`))
  }
  if ((req.mode === "visage" || req.mode === "retouche") && !source) throw new Error("ce mode demande une photo")
  if (source && !imageExt(source)) throw new Error("format de photo non reconnu (JPEG, PNG ou WebP)")
  const prompt = req.prompt.trim().slice(0, 1500)
  if (!prompt) throw new Error("consigne vide")

  const job: ForgeJob = {
    id: newId(),
    mode: req.mode,
    label: (req.label ?? prompt).trim().slice(0, 200),
    status: "queued",
    progress: 0,
    stage: "INITIALISATION",
    ahead: 0,
    hasSource: Boolean(source),
    startedAt: Date.now()
  }
  await mkdir(FORGE_DIR, { recursive: true })
  if (source) await writeFile(join(FORGE_DIR, `${job.id}-source.jpg`), source)
  list.push(job)
  await save()
  publish(job)
  void run(job, prompt, source)
  return job
}

async function run(job: ForgeJob, prompt: string, source: Buffer | null) {
  try {
    const ping = await agentFetch("/comfy/ping", {}, 8000)
    if (!ping?.ok) throw new Error(ping ? "ComfyUI n'est pas lance sur le PC fixe" : "le PC fixe ne repond pas")

    const size = source ? imageSize(source) : null
    let result: { data: Buffer; ext: string }

    if (job.mode === "video") {
      let start = source
      let from = 0
      if (!start) {
        // Pas de photo : JARVIS compose d'abord l'image de depart.
        job.stage = "IMAGE DE DEPART"
        publish(job)
        start = (await runGraph(job, imageGraph(prompt, { width: 1280, height: 704 }, `jarvis/${job.id}-start`), 0, 0.2, 15 * 60_000)).data
        from = 0.2
      }
      const name = await upload(start, `${job.id}-start.${imageExt(start) ?? "png"}`)
      const dims = videoSize(imageSize(start))
      result = await runGraph(job, videoGraph(prompt, name, dims, `jarvis/${job.id}`), from, 1, 45 * 60_000)
    } else if (job.mode === "image") {
      result = await runGraph(job, imageGraph(prompt, { width: 1024, height: 1024 }, `jarvis/${job.id}`), 0, 1, 15 * 60_000)
    } else {
      const name = await upload(source!, `${job.id}-src.${imageExt(source!)}`)
      try {
        const graph = job.mode === "visage" ? faceGraph(prompt, name, fit(size), `jarvis/${job.id}`) : retouchGraph(prompt, name, fit(size), `jarvis/${job.id}`)
        result = await runGraph(job, graph, 0, 1, 15 * 60_000)
      } catch (error) {
        // Aucun visage reconnu : la photo est reinterpretee dans son ensemble.
        if (job.mode !== "visage" || !/no face|face not|visage/i.test(String(error))) throw error
        job.mode = "retouche"
        job.stage = "AUCUN VISAGE : RETOUCHE"
        job.progress = 0
        publish(job)
        result = await runGraph(job, retouchGraph(prompt, name, fit(size), `jarvis/${job.id}`), 0, 1, 15 * 60_000)
      }
    }

    await writeFile(join(FORGE_DIR, `${job.id}.${result.ext}`), result.data)
    const kind = result.ext === "mp4" || result.ext === "webm" ? "video" : "image"
    job.result = { kind, ext: result.ext, ...(kind === "image" ? imageSize(result.data) ?? {} : {}) }
    Object.assign(job, { status: "done", progress: 1, stage: "TERMINE", ahead: 0, endedAt: Date.now() })
    await save()
    publish(job)
    const seconds = Math.round((job.endedAt! - job.startedAt) / 1000)
    const say = kind === "video" ? "Votre video est prete, monsieur." : "Votre creation est prete, monsieur."
    emit({ type: "assistant_start", id: `forge_${job.id}` })
    emit({ type: "assistant_end", id: `forge_${job.id}`, text: say })
    void notify(`${job.label} (${seconds} s)`, {
      title: kind === "video" ? "Atelier JARVIS : video prete" : "Atelier JARVIS : creation prete",
      tags: ["art"],
      ...(result.data.length < 14 * 1024 * 1024
        ? { image: result.data, filename: `${job.id}.${result.ext}`, mime: kind === "video" ? "video/mp4" : "image/png" }
        : {})
    })
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0].trim().slice(0, 160)
    Object.assign(job, { status: "error", error: message, endedAt: Date.now() })
    await save()
    publish(job)
    emit({ type: "notice", level: "error", message: `Atelier : ${job.error}` })
  }
}

/* ------------------------------------------------------------------ consigne pour le modele */

/** Photo envoyee avec une consigne : le modele ecrit le prompt anglais et lance l'atelier. */
export function forgePrompt(photo: string, text: string, cli: string): string {
  return [
    `[[jarvis:atelier]] Monsieur a envoye une photo (${photo}) avec la consigne : « ${text || "(aucune consigne)"} ».`,
    "Choisis le mode : « visage » si la consigne transforme une personne de la photo (moi, lui, elle, nous, portrait) en gardant son visage ;",
    "« retouche » si elle reinterprete la photo entiere (objet, animal, lieu, style a appliquer) ; « video » si elle demande d'animer la photo.",
    "Ecris un prompt anglais riche et fidele (40 a 80 mots : sujet, tenue, decor, lumiere, style, cadrage ; pour une video, le mouvement et la camera).",
    "En mode visage, decris la personne comme « a man » ou « a woman » sans decrire ses traits.",
    "Ne lis la photo avec ton outil de lecture que si la consigne est trop vague pour ecrire le prompt.",
    `Puis lance une seule fois : & "${cli}" creer <mode> --image "${photo}" --label "consigne de monsieur en francais" "prompt anglais"`,
    "Reponds ensuite en une phrase courte que c'est lance (le suivi s'affiche tout seul). Sans consigne, demande simplement ce qu'il faut en faire."
  ].join(" ")
}
