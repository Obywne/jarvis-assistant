/**
 * Agent JARVIS pour le PC fixe.
 *
 * Tourne dans la session de l'utilisateur (fenetre « JARVIS Agent »), ecoute
 * uniquement sur l'adresse Tailscale, et n'accepte que les requetes portant la
 * cle de agent-config.json. Fonctions limitees et explicites :
 *   GET  /status          etat (jeu en cours, sentinelle)
 *   GET  /screen.jpg      capture de l'ecran
 *   POST /sentinel?on=1   surveillance webcam (photo envoyee sur le telephone)
 *   POST /launch          ouvrir une application, un fichier ou un lien
 *   GET  /games?days=7    temps de jeu par jeu
 *   GET  /health          carte graphique, processeur, memoire
 *   POST /clip            enregistre les 30 dernieres secondes de la partie
 *   POST /media?action=   lecture/pause, piste, volume, micro Discord
 *   /comfy/...            atelier : relais vers ComfyUI (127.0.0.1:8188) avec suivi
 *                         de progression. Ne fait que mettre en file, jamais d'annulation.
 */
"use strict"
const http = require("node:http")
const https = require("node:https")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const crypto = require("node:crypto")
const { execFile, spawn } = require("node:child_process")

const VERSION = "1.5.0"
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "agent-config.json"), "utf8").replace(/^﻿/, ""))
const PORT = config.port || 8778
const WORK = path.join(os.tmpdir(), "jarvis-agent")
fs.mkdirSync(WORK, { recursive: true })

const log = (...args) => console.log(new Date().toLocaleTimeString("fr-FR"), ...args)

function tailscaleIP() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== "IPv4" || a.internal) continue
      const [x, y] = a.address.split(".").map(Number)
      if (x === 100 && y >= 64 && y <= 127) return a.address
    }
  }
  return null
}

function authorized(req, url) {
  const given = Buffer.from(String(req.headers["x-jarvis-token"] || url.searchParams.get("k") || ""))
  const wanted = Buffer.from(config.token)
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted)
}

/* ------------------------------------------------------------ jeu en cours */

const GAMES = (config.games || []).map((g) => g.toLowerCase())
let gaming = null

/* Journal des parties (jeu, debut, fin), conserve sur ce PC. */
const SESSIONS = path.join(__dirname, "sessions.json")
let sessions = []
let current = null
try {
  const saved = JSON.parse(fs.readFileSync(SESSIONS, "utf8"))
  sessions = Array.isArray(saved) ? saved : saved.sessions || []
  // Partie en cours lors d'un arret de l'agent : on la garde, close a son dernier releve.
  if (saved.current && saved.current.end - saved.current.start > 60000) sessions.push(saved.current)
} catch {}

function saveSessions() {
  const cutoff = Date.now() - 400 * 86400000
  sessions = sessions.filter((s) => s.end > cutoff)
  fs.writeFile(SESSIONS, JSON.stringify({ sessions, current }), () => {})
}

function checkGames() {
  execFile("tasklist", ["/fo", "csv", "/nh"], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
    if (error) return
    const names = stdout.split(/\r?\n/).map((l) => (l.split('","')[0] || "").replace(/^"/, "").toLowerCase())
    const found = names.find((n) => GAMES.includes(n)) || null
    if (found !== gaming) {
      log(found ? `Jeu detecte : ${found}` : "Plus de jeu en cours")
      if (current) {
        current.end = Date.now()
        if (current.end - current.start > 60000) sessions.push(current)
        current = null
        saveSessions()
      }
      if (found) current = { game: found, start: Date.now(), end: Date.now(), maxGpu: 0 }
      if (found) startReplay()
      else stopReplay()
    }
    if (current) {
      current.end = Date.now()
      saveSessions()
      void sampleHealth()
    }
    gaming = found
  })
}

/* ------------------------------------------------------------ sante */

function gpuHealth() {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,temperature.gpu,utilization.gpu,power.draw", "--format=csv,noheader,nounits"],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => {
        if (error) return resolve(null)
        const [name, temp, util, power] = stdout.trim().split(/\s*,\s*/)
        resolve({ name, temp: Number(temp), util: Number(util), power: Math.round(Number(power)) })
      }
    )
  })
}

let cpuPrev = os.cpus()
function cpuLoad() {
  const now = os.cpus()
  let idle = 0
  let total = 0
  now.forEach((c, i) => {
    const p = cpuPrev[i].times
    for (const k of Object.keys(c.times)) total += c.times[k] - p[k]
    idle += c.times.idle - p.idle
  })
  cpuPrev = now
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0
}

let lastHeatAlert = 0
async function sampleHealth() {
  const gpu = await gpuHealth()
  if (!gpu || !current) return
  current.maxGpu = Math.max(current.maxGpu || 0, gpu.temp)
  if (gpu.temp >= 85 && Date.now() - lastHeatAlert > 15 * 60000) {
    lastHeatAlert = Date.now()
    log(`Surchauffe GPU : ${gpu.temp} C`)
    const text = `La carte graphique est a ${gpu.temp} degres (${gpu.util} % d'utilisation, ${gpu.power} W).`
    relayAlert({ title: "Surchauffe du PC fixe", message: text, priority: 4, tags: ["fire"] }, () => {
      const req = https.request(`https://ntfy.sh/${config.topic}`, {
        method: "POST",
        headers: { Title: "Surchauffe du PC fixe", Priority: "4", Tags: "fire" }
      }, (res) => res.resume())
      req.on("error", () => {})
      req.end(text)
    })
  }
}

/* ------------------------------------------------------------ clips (memoire tournante) */

const REPLAY_DIR = path.join(WORK, "replay")
let replay = null

function startReplay() {
  if (replay || config.clips === false) return
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) return
  fs.mkdirSync(REPLAY_DIR, { recursive: true })
  for (const f of fs.readdirSync(REPLAY_DIR)) fs.rmSync(path.join(REPLAY_DIR, f), { force: true })
  // Capture GPU (Desktop Duplication) + encodeur NVENC : quasi aucun impact sur le jeu.
  const proc = spawn(ffmpeg, [
    "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `ddagrab=output_idx=${config.clipMonitor || 0}:framerate=30`,
    "-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23",
    "-f", "segment", "-segment_time", "10", "-segment_wrap", "6", "-segment_format", "mpegts", "-reset_timestamps", "1",
    path.join(REPLAY_DIR, "buf%d.ts")
  ], { windowsHide: true })
  let errors = ""
  proc.stderr.on("data", (d) => (errors += d))
  proc.on("exit", () => {
    if (replay === proc) {
      replay = null
      if (errors.trim()) log("Memoire de clip arretee :", errors.trim().slice(0, 200))
    }
  })
  replay = proc
  log("Memoire de clip active (60 s)")
}

function stopReplay() {
  if (!replay) return
  const proc = replay
  replay = null
  proc.kill()
  log("Memoire de clip arretee")
}

function saveClip() {
  return new Promise((resolve, reject) => {
    if (!replay) return reject(new Error("aucune partie en cours"))
    const ffmpeg = findFfmpeg()
    const parts = fs
      .readdirSync(REPLAY_DIR)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => ({ f: path.join(REPLAY_DIR, f), t: fs.statSync(path.join(REPLAY_DIR, f)).mtimeMs }))
      .sort((a, b) => a.t - b.t)
      .slice(-4)
    if (!parts.length) return reject(new Error("memoire de clip encore vide"))
    const list = path.join(WORK, "clip-list.txt")
    fs.writeFileSync(list, parts.map((p) => `file '${p.f.replace(/'/g, "'\\''")}'`).join("\n"))
    const dir = path.join(os.homedir(), "Videos", "JARVIS Clips")
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
    const out = path.join(dir, `clip-${gaming ? gaming.replace(/\.exe$/i, "") + "-" : ""}${stamp}.mp4`)
    execFile(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-y", out], { windowsHide: true, timeout: 30000 }, (error) => {
      if (error) return reject(new Error("assemblage du clip impossible"))
      log("Clip enregistre :", out)
      resolve(out)
    })
  })
}

/* ------------------------------------------------------------ telecommande */

// Touches virtuelles via WScript.Shell : 179 lecture/pause, 176 suivant, 177 precedent, 175/174 volume, 173 muet.
const MEDIA = {
  playpause: "[char]179", next: "[char]176", prev: "[char]177", mute: "[char]173",
  volup: "([string][char]175) * 5", voldown: "([string][char]174) * 5",
  // Raccourci Discord « activer/desactiver le micro » (a regler en global dans Discord).
  discordmute: "'^+m'"
}

function media(action) {
  return new Promise((resolve, reject) => {
    const keys = MEDIA[action]
    if (!keys) return reject(new Error("action inconnue"))
    execFile("powershell.exe", ["-NoProfile", "-Command", `(New-Object -ComObject WScript.Shell).SendKeys(${keys})`], { windowsHide: true, timeout: 8000 }, (error) =>
      error ? reject(new Error("touche non envoyee")) : resolve(action)
    )
  })
}

/* ------------------------------------------------------------ ouvrir une application */

/** Raccourci du menu Demarrer ou du Bureau correspondant au nom donne. */
function findShortcut(name) {
  const wanted = name.toLowerCase()
  const roots = [
    path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu"),
    path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu"),
    path.join(os.homedir(), "Desktop"),
    path.join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop")
  ]
  const found = []
  for (const root of roots) {
    const stack = [root]
    while (stack.length) {
      const dir = stack.pop()
      let entries = []
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) stack.push(full)
        else if (/\.(lnk|url)$/i.test(e.name)) {
          const base = e.name.replace(/\.(lnk|url)$/i, "").toLowerCase()
          if (base === wanted) return full
          if (base.includes(wanted)) found.push(full)
        }
      }
    }
  }
  return found.sort((a, b) => a.length - b.length)[0] || null
}

/** Temps de jeu par jeu depuis `days` jours (partie en cours comprise). */
function playtime(days) {
  const since = Date.now() - days * 86400000
  const totals = {}
  const heat = {}
  for (const s of [...sessions, ...(current ? [current] : [])]) {
    const start = Math.max(s.start, since)
    if (s.end <= start) continue
    totals[s.game] = (totals[s.game] || 0) + (s.end - start)
    heat[s.game] = Math.max(heat[s.game] || 0, s.maxGpu || 0)
  }
  return Object.entries(totals)
    .map(([game, ms]) => ({ game, minutes: Math.round(ms / 60000), maxGpu: heat[game] || null }))
    .sort((a, b) => b.minutes - a.minutes)
}
setInterval(checkGames, 15000)
checkGames()

/* ------------------------------------------------------------ capture ecran */

// Ancien script PowerShell de capture (bloque par Defender) : on le retire s'il traine.
try {
  fs.unlinkSync(path.join(WORK, "shot.ps1"))
} catch {}

/** Capture avec ffmpeg (gdigrab), l'outil standard d'enregistrement d'ecran. */
function screenshot() {
  const file = path.join(WORK, `screen-${Date.now()}.jpg`)
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      ffmpeg,
      ["-hide_banner", "-loglevel", "error", "-f", "gdigrab", "-i", "desktop", "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "5", "-y", file],
      { windowsHide: true, timeout: 15000 },
      () => {
        try {
          const data = fs.readFileSync(file)
          fs.unlinkSync(file)
          resolve(data)
        } catch {
          resolve(null)
        }
      }
    )
  })
}

/* ------------------------------------------------------------ sentinelle */

function findFfmpeg() {
  const fromPath = (process.env.PATH || "").split(";").map((d) => path.join(d, "ffmpeg.exe")).find((p) => fs.existsSync(p))
  if (fromPath) return fromPath
  const root = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages")
  try {
    for (const pkg of fs.readdirSync(root).filter((d) => /ffmpeg/i.test(d))) {
      const stack = [path.join(root, pkg)]
      while (stack.length) {
        const dir = stack.pop()
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) stack.push(full)
          else if (entry.name.toLowerCase() === "ffmpeg.exe") return full
        }
      }
    }
  } catch {}
  return null
}

let sentinel = null

/**
 * Alerte confiee a JARVIS (config.relay) : il l'affiche dans l'appli du
 * telephone, comme les siennes. Si JARVIS ne repond pas, `fallback` l'envoie
 * directement par ntfy, comme avant.
 */
function relayAlert(alert, fallback) {
  if (!config.relay) return fallback()
  let settled = false
  const done = (ok) => {
    if (settled) return
    settled = true
    if (!ok) fallback()
  }
  try {
    const body = Buffer.from(JSON.stringify(alert), "utf8")
    const req = http.request(config.relay, { method: "POST", headers: { "content-type": "application/json", "content-length": body.length }, timeout: 8000 }, (res) => {
      res.resume()
      done(res.statusCode === 200)
    })
    req.on("timeout", () => req.destroy(new Error("delai")))
    req.on("error", () => done(false))
    req.end(body)
  } catch {
    done(false)
  }
}

function notifyPhoto(file) {
  const image = fs.readFileSync(file)
  const actions = config.actionDisarm ? [{ label: "Desactiver", url: config.actionDisarm }] : []
  relayAlert(
    { title: "Sentinelle : mouvement sur le PC fixe", message: "Mouvement detecte devant la webcam du PC fixe.", priority: 5, tags: ["rotating_light"], image: image.toString("base64"), actions },
    () => notifyPhotoDirect(image)
  )
}

function notifyPhotoDirect(image) {
  const encode = (v) => `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`
  const headers = {
    Title: encode("Sentinelle : mouvement sur le PC fixe"),
    Message: encode("Mouvement detecte devant la webcam du PC fixe."),
    Filename: "sentinelle.jpg",
    Priority: "5",
    Tags: "rotating_light",
    "Content-Length": image.length
  }
  if (config.actionDisarm) headers.Actions = `http, Desactiver, ${config.actionDisarm}, method=POST, clear=true`
  const req = https.request(`https://ntfy.sh/${config.topic}`, { method: "PUT", headers }, (res) => res.resume())
  req.on("error", (e) => log("Envoi de la photo impossible :", e.message))
  req.end(image)
}

function startSentinel() {
  if (sentinel) return "deja active"
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) return "ffmpeg introuvable"
  const jpg = path.join(WORK, "sentinel.jpg")
  const args = [
    "-hide_banner", "-loglevel", "error", "-f", "dshow", "-i", `video=${config.camera}`,
    "-filter_complex", "[0:v]fps=1,split=2[a][b];[a]scale=32:24,format=gray[g];[b]scale=960:-2[j]",
    "-map", "[g]", "-f", "rawvideo", "pipe:1",
    "-map", "[j]", "-q:v", "5", "-update", "1", "-y", jpg
  ]
  const proc = spawn(ffmpeg, args, { windowsHide: true })
  const started = Date.now()
  let buffer = Buffer.alloc(0)
  let previous = null
  let hits = 0
  let last = 0
  proc.stdout.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length >= 768) {
      const frame = buffer.subarray(0, 768)
      buffer = buffer.subarray(768)
      if (previous && Date.now() - started > 20000) {
        let changed = 0
        for (let i = 0; i < 768; i++) if (Math.abs(frame[i] - previous[i]) > 28) changed++
        hits = changed > 60 ? hits + 1 : 0
        if (hits >= 2 && Date.now() - last > 60000) {
          hits = 0
          last = Date.now()
          log("Mouvement detecte, photo envoyee")
          setTimeout(() => {
            try {
              notifyPhoto(jpg)
            } catch (e) {
              log("Photo indisponible :", e.message)
            }
          }, 600)
        }
      }
      previous = Buffer.from(frame)
    }
  })
  let errors = ""
  proc.stderr.on("data", (d) => (errors += d))
  proc.on("exit", () => {
    if (sentinel === proc) {
      sentinel = null
      log("Sentinelle arretee", errors.trim().slice(0, 200))
    }
  })
  sentinel = proc
  log("Sentinelle activee")
  return "active"
}

function stopSentinel() {
  if (!sentinel) return "deja arretee"
  const proc = sentinel
  sentinel = null
  proc.kill()
  log("Sentinelle desactivee")
  return "arretee"
}

/* ------------------------------------------------------------ atelier (ComfyUI) */

const COMFY = config.comfy || "http://127.0.0.1:8188"
// Identifiant propre a ce processus : un doublon qui demarre puis se ferme ne
// doit pas couper la liaison de l'agent en place (ComfyUI range par identifiant).
const COMFY_CLIENT = `jarvis-agent-${crypto.randomBytes(4).toString("hex")}`
let wsLast = 0
/** Travaux soumis par JARVIS : etat suivi en direct par le canal WebSocket de ComfyUI. */
const jobs = new Map()
let comfyWs = null
let wsMessages = 0

function comfySocket() {
  if (comfyWs || typeof WebSocket !== "function") return
  let ws
  try {
    ws = new WebSocket(`${COMFY.replace(/^http/, "ws")}/ws?clientId=${COMFY_CLIENT}`)
  } catch {
    return setTimeout(comfySocket, 10000)
  }
  comfyWs = ws
  ws.onopen = () => log("Atelier : liaison ComfyUI etablie")
  ws.onmessage = (e) => {
    wsMessages++
    wsLast = Date.now()
    if (typeof e.data !== "string") return
    let m
    try {
      m = JSON.parse(e.data)
    } catch {
      return
    }
    const d = m.data || {}
    const job = d.prompt_id && jobs.get(d.prompt_id)
    if (!job) return
    job.at = Date.now()
    if (m.type === "execution_start") job.state = "running"
    else if (m.type === "execution_cached") for (const n of d.nodes || []) job.done.add(String(n))
    else if (m.type === "progress") Object.assign(job, { state: "running", node: String(d.node), value: d.value, max: d.max })
    else if (m.type === "progress_state") {
      // Format recent : etat de chaque noeud (en cours, termine) en un seul message.
      for (const [n, s] of Object.entries(d.nodes || {})) {
        if (s.state === "finished") job.done.add(String(n))
        else if (s.state === "running") Object.assign(job, { state: "running", node: String(n), value: s.value, max: s.max })
      }
    }
    else if (m.type === "executing") {
      if (job.node && job.node !== String(d.node)) job.done.add(job.node)
      if (d.node == null) job.state = "done"
      else Object.assign(job, { state: "running", node: String(d.node), value: 0, max: 0 })
    } else if (m.type === "execution_success") job.state = "done"
    else if (m.type === "execution_error") Object.assign(job, { state: "error", error: String(d.exception_message || "erreur").trim().slice(0, 300) })
    else if (m.type === "execution_interrupted") Object.assign(job, { state: "error", error: "travail interrompu" })
  }
  ws.onclose = () => {
    if (comfyWs !== ws) return
    comfyWs = null
    setTimeout(comfySocket, 5000)
  }
  ws.onerror = () => {}
}
setInterval(() => {
  for (const [id, job] of jobs) if (Date.now() - job.at > 6 * 3600000) jobs.delete(id)
}, 600000)

// Liaison silencieuse pendant un travail : on la renouvelle (ComfyUI renvoie alors l'etape en cours).
setInterval(() => {
  const busy = [...jobs.values()].some((j) => j.state === "running" || j.state === "queued")
  if (busy && comfyWs && Date.now() - wsLast > 60000) {
    log("Atelier : liaison ComfyUI muette, reconnexion")
    wsLast = Date.now()
    try {
      comfyWs.close()
    } catch {}
    comfyWs = null
    comfySocket()
  }
}, 15000)

async function comfy(pathname, init = {}) {
  return fetch(COMFY + pathname, { ...init, signal: AbortSignal.timeout(init.timeout || 30000) })
}

/** Etat d'un travail : progression, place dans la file, fichiers produits. */
async function comfyJob(id) {
  const job = jobs.get(id) || { state: "unknown", done: new Set() }
  const out = { state: job.state, node: job.node || null, value: job.value || 0, max: job.max || 0, done: [...job.done], error: job.error || null, ahead: 0, outputs: [], live: Boolean(comfyWs && comfyWs.readyState === 1) }
  let inQueue = false
  try {
    const q = await (await comfy("/queue", { timeout: 8000 })).json()
    const running = (q.queue_running || []).map((x) => x[1])
    const pending = (q.queue_pending || []).slice().sort((a, b) => a[0] - b[0]).map((x) => x[1])
    if (running.includes(id)) {
      inQueue = true
      out.state = "running"
    } else if (pending.includes(id)) {
      inQueue = true
      out.state = "queued"
      out.ahead = running.length + pending.indexOf(id)
    }
  } catch {}
  if (!inQueue) {
    try {
      const history = (await (await comfy(`/history/${encodeURIComponent(id)}`, { timeout: 10000 })).json())[id]
      if (history) {
        for (const node of Object.values(history.outputs || {})) {
          for (const list of Object.values(node || {})) {
            if (!Array.isArray(list)) continue
            for (const f of list) if (f && typeof f.filename === "string") out.outputs.push({ filename: f.filename, subfolder: f.subfolder || "", type: f.type || "output" })
          }
        }
        const status = history.status || {}
        if (status.status_str === "error") {
          out.state = "error"
          const err = (status.messages || []).find((x) => x[0] === "execution_error")
          out.error = out.error || (err && err[1] && String(err[1].exception_message || "").trim().slice(0, 300)) || "echec de la generation"
        } else if (out.outputs.length) out.state = "done"
      }
    } catch {}
  }
  return out
}

function readBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on("data", (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error("trop volumineux"))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}

async function comfyRoute(req, res, url) {
  const sub = url.pathname.slice("/comfy".length)
  if (req.method === "GET" && sub === "/ping") {
    try {
      const s = await (await comfy("/system_stats", { timeout: 5000 })).json()
      const d = (s.devices || [])[0] || {}
      return json(res, 200, {
        ok: true,
        version: s.system && s.system.comfyui_version,
        vramFree: d.vram_free,
        vramTotal: d.vram_total,
        live: Boolean(comfyWs && comfyWs.readyState === 1),
        messages: wsMessages
      })
    } catch {
      return json(res, 503, { error: "ComfyUI ne repond pas sur le PC fixe" })
    }
  }
  if (req.method === "POST" && sub === "/upload") {
    const name = String(url.searchParams.get("name") || "")
    if (!/^[\w.-]{1,80}\.(png|jpe?g|webp)$/i.test(name)) return json(res, 400, { error: "nom invalide" })
    const data = await readBuffer(req, 25 * 1024 * 1024)
    const form = new FormData()
    form.append("image", new Blob([data]), name)
    form.append("overwrite", "true")
    form.append("subfolder", "jarvis")
    const r = await comfy("/upload/image", { method: "POST", body: form, timeout: 60000 })
    return json(res, r.status, await r.json().catch(() => ({ error: "envoi refuse" })))
  }
  if (req.method === "POST" && sub === "/prompt") {
    const body = JSON.parse((await readBuffer(req, 4 * 1024 * 1024)).toString("utf8") || "{}")
    comfySocket()
    const r = await comfy("/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: body.prompt, client_id: COMFY_CLIENT })
    })
    const answer = await r.json().catch(() => ({}))
    if (r.ok && answer.prompt_id) {
      jobs.set(answer.prompt_id, { state: "queued", done: new Set(), at: Date.now() })
      log("Atelier : travail en file", answer.prompt_id)
    }
    return json(res, r.status, answer)
  }
  if (req.method === "GET" && sub === "/job") {
    return json(res, 200, await comfyJob(String(url.searchParams.get("id") || "")))
  }
  if (req.method === "GET" && sub === "/view") {
    const q = new URLSearchParams({
      filename: url.searchParams.get("filename") || "",
      subfolder: url.searchParams.get("subfolder") || "",
      type: url.searchParams.get("type") || "output"
    })
    const r = await comfy(`/view?${q}`, { timeout: 120000 })
    if (!r.ok) return json(res, r.status, { error: "fichier introuvable" })
    const data = Buffer.from(await r.arrayBuffer())
    res.writeHead(200, { "content-type": r.headers.get("content-type") || "application/octet-stream", "content-length": data.length, "cache-control": "no-store" })
    return res.end(data)
  }
  return json(res, 404, { error: "inconnu" })
}

/* ------------------------------------------------------------ serveur */

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = ""
    req.on("data", (c) => {
      data += c
      if (data.length > 8192) req.destroy()
    })
    req.on("end", () => resolve(data))
  })
}

// Connecteur appaire : liaison chiffree avec le certificat de ce poste (voir connector.ts).
// Sinon, comme avant, liaison simple reservee a Tailscale, qui chiffre deja tout.
const TLS_CERT = path.join(__dirname, "tls-cert.pem")
const TLS_KEY = path.join(__dirname, "tls-key.pem")
const SECURE = fs.existsSync(TLS_CERT) && fs.existsSync(TLS_KEY)
const createServer = (handler) =>
  SECURE ? https.createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, handler) : http.createServer(handler)

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://agent")
  if (!authorized(req, url)) return json(res, 401, { error: "acces refuse" })
  try {
    if (url.pathname.startsWith("/comfy/")) return await comfyRoute(req, res, url)
    if (req.method === "GET" && url.pathname === "/status") {
      return json(res, 200, { version: VERSION, gaming: Boolean(gaming), game: gaming, sentinel: Boolean(sentinel), camera: config.camera })
    }
    if (req.method === "GET" && url.pathname === "/health") {
      const gpu = await gpuHealth()
      return json(res, 200, {
        gpu,
        cpu: cpuLoad(),
        mem: Math.round((1 - os.freemem() / os.totalmem()) * 100),
        uptimeHours: Math.round(os.uptime() / 360) / 10,
        sessionMaxGpu: current ? current.maxGpu || null : null,
        clips: Boolean(replay)
      })
    }
    if (req.method === "POST" && url.pathname === "/clip") {
      try {
        return json(res, 200, { file: await saveClip() })
      } catch (e) {
        return json(res, 409, { error: e.message })
      }
    }
    if (req.method === "POST" && url.pathname === "/media") {
      try {
        return json(res, 200, { done: await media(url.searchParams.get("action")) })
      } catch (e) {
        return json(res, 400, { error: e.message })
      }
    }
    if (req.method === "GET" && url.pathname === "/games") {
      const days = Math.min(400, Math.max(1, Number(url.searchParams.get("days")) || 7))
      return json(res, 200, { days, games: playtime(days) })
    }
    if (req.method === "GET" && url.pathname === "/screen.jpg") {
      const jpg = await screenshot()
      if (!jpg) return json(res, 503, { error: "capture impossible" })
      res.writeHead(200, { "content-type": "image/jpeg", "content-length": jpg.length, "cache-control": "no-store" })
      return res.end(jpg)
    }
    if (req.method === "POST" && url.pathname === "/sentinel") {
      const on = url.searchParams.get("on") === "1"
      const state = on ? startSentinel() : stopSentinel()
      if (on && state === "active") {
        // Laisse a ffmpeg le temps d'ouvrir la webcam, ou d'echouer.
        await new Promise((r) => setTimeout(r, 3000))
        if (!sentinel) return json(res, 500, { error: "webcam indisponible (deja utilisee par une autre application ?)" })
      }
      return json(res, 200, { state })
    }
    if (req.method === "POST" && url.pathname === "/launch") {
      const asked = String(JSON.parse((await readBody(req)) || "{}").target || "").trim()
      if (!asked || /["&|<>^]/.test(asked)) return json(res, 400, { error: "cible invalide" })
      const target = /^[a-z]+:|[\\/]/i.test(asked) ? asked : findShortcut(asked) || asked
      spawn("cmd.exe", ["/d", "/c", "start", "", target], { windowsHide: true, detached: true, stdio: "ignore" }).unref()
      log("Ouverture :", target)
      return json(res, 200, { opened: path.basename(target).replace(/\.(lnk|url)$/i, "") })
    }
    json(res, 404, { error: "inconnu" })
  } catch (e) {
    json(res, 500, { error: String(e && e.message) })
  }
})

// Un seul agent a la fois : un doublon se ferme proprement (code 3, qui arrete aussi sa boucle).
server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    log("Un autre agent JARVIS tourne deja. Cette fenetre se ferme.")
    setTimeout(() => process.exit(3), 1500)
    return
  }
  log("Erreur du serveur :", error.message)
})

function listen() {
  // Connecteur appaire sur le reseau local (config.lan) : toutes les interfaces.
  // Sinon, comme avant, l'adresse Tailscale seule.
  // Jamais d'ecoute en clair sur le reseau local : il faut la liaison chiffree.
  const host = config.lan && SECURE ? "0.0.0.0" : tailscaleIP()
  if (!host) {
    log("Tailscale introuvable, nouvel essai dans 30 s")
    return setTimeout(listen, 30000)
  }
  server.listen(PORT, host, () => {
    log(`JARVIS Agent ${VERSION} en ecoute sur ${host}:${PORT}`)
    // Seul l'agent en place se relie a ComfyUI (jamais un doublon sur le depart).
    comfySocket()
  })
}

process.title = "JARVIS Agent"

// Enregistrements orphelins d'une execution precedente arretee brutalement.
execFile(
  "powershell.exe",
  ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\" | Where-Object { $_.CommandLine -match 'jarvis-agent' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
  { windowsHide: true, timeout: 15000 },
  () => listen()
)

for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) {
  process.on(signal, () => {
    stopReplay()
    stopSentinel()
    process.exit(0)
  })
}
process.on("exit", () => {
  if (replay) replay.kill()
  if (sentinel) sentinel.kill()
})
