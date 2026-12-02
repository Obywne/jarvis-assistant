import { readFile } from "node:fs/promises"
import { request, type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http"
import { endWhenPinned } from "./tls"
import { request as secureRequest } from "node:https"
import { join } from "node:path"
import type { JarvisEvent } from "../shared/types"
import { UI_BIN } from "./ui"

/**
 * PC en client du coeur de JARVIS (serveur de la maison).
 *
 * Le cerveau, la memoire, les listes et les alarmes vivent sur le serveur ; ce
 * PC garde son ecran, son micro, sa voix et ses applis. Ce lien remplace la
 * session locale : ce que monsieur dit ou ecrit ici part au coeur, et tout ce
 * que le coeur emet revient dans la fenetre, comme avant.
 *
 * Dans l'autre sens, le cerveau commande ce PC (« pc launch steam », capture
 * de son ecran...) : le coeur envoie la commande, ce PC l'execute sur sa
 * propre passerelle et renvoie le compte rendu.
 *
 * Il prend les memes noms de methodes que la session locale, pour que le reste
 * de l'application n'ait pas a changer.
 *
 * Active par %LOCALAPPDATA%\Jarvis\core.json : { "url": "http://100.x.y.z:8777" }.
 * La cle est celle de mobile.json (la meme que sur le coeur).
 */
export type CoreConfig = {
  url: string
  token: string
  /** Certificat du principal, retenu a l'appairage (liaison https du reseau local). */
  cert?: string
}

const DIR = join(process.env.LOCALAPPDATA ?? "", "Jarvis")

export async function coreConfig(): Promise<CoreConfig | null> {
  try {
    const conf = JSON.parse((await readFile(join(DIR, "core.json"), "utf8")).replace(/^﻿/, ""))
    if (conf?.off === true || typeof conf?.url !== "string") return null
    // La cle vient de l'appairage (core.json). A defaut seulement, celle de mobile.json
    // (installations anciennes, ou la cle etait la meme des deux cotes) : ce fichier
    // n'existe pas sur un poste qui vient d'etre appaire.
    let token: unknown = conf.token
    if (typeof token !== "string" || !token) {
      const mobile = JSON.parse((await readFile(join(DIR, "mobile.json"), "utf8")).replace(/^﻿/, ""))
      token = mobile?.token
    }
    if (typeof token !== "string" || !token) return null
    return { url: conf.url.replace(/\/+$/, ""), token, cert: typeof conf.cert === "string" ? conf.cert : undefined }
  } catch {
    return null
  }
}

/** Une commande de la passerelle locale de ce PC, comme l'appelle jarvis-ui. */
async function runLocal(command: string, args: string[]): Promise<{ ok: boolean; text: string }> {
  let bridge: { port: number; token: string }
  try {
    bridge = JSON.parse(await readFile(join(UI_BIN, "bridge.json"), "utf8"))
  } catch {
    return { ok: false, text: "passerelle du PC introuvable" }
  }
  const body = JSON.stringify({ command, args })
  return new Promise((resolve) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: bridge.port,
        path: "/ui",
        method: "POST",
        timeout: 85_000,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-jarvis-token": bridge.token }
      },
      (res) => {
        let out = ""
        res.setEncoding("utf8")
        res.on("data", (c) => (out += c))
        res.on("end", () => {
          try {
            const parsed = JSON.parse(out)
            resolve({ ok: parsed.ok !== false, text: String(parsed.message ?? "") })
          } catch {
            resolve({ ok: res.statusCode === 200, text: out.trim() })
          }
        })
      }
    )
    req.on("timeout", () => req.destroy(new Error("delai depasse")))
    req.on("error", (e) => resolve({ ok: false, text: `passerelle du PC : ${e.message}` }))
    req.end(body)
  })
}

export class CoreLink {
  private emit: (event: JarvisEvent) => void = () => {}
  private running = false
  private current: IncomingMessage | null = null
  private wait = 2000
  private online = false

  constructor(private readonly conf: CoreConfig) {}

  attach(emit: (event: JarvisEvent) => void) {
    this.emit = emit
  }

  async start() {
    this.running = true
    void this.loop()
  }

  async stop() {
    this.running = false
    this.current?.destroy()
  }

  /** Vrai tant que le flux du coeur est ouvert. */
  get connected() {
    return this.online
  }

  private url(path: string, extra = "") {
    return new URL(`${this.conf.url}${path}?k=${encodeURIComponent(this.conf.token)}${extra}`)
  }

  /**
   * Requete vers le principal. En https (reseau local), seul le certificat
   * retenu a l'appairage est accepte (voir finish) : tout autre fait echouer
   * la liaison avant que la cle ne parte.
   */
  private open(u: URL, options: RequestOptions, onResponse: (res: IncomingMessage) => void) {
    const base = { host: u.hostname, port: u.port, path: u.pathname + u.search, ...options }
    if (u.protocol !== "https:") return request(base, onResponse)
    if (!this.conf.cert) throw new Error("certificat du principal manquant")
    return secureRequest({ ...base, rejectUnauthorized: false, agent: false }, onResponse)
  }

  /** Envoie la requete : tout de suite en clair (Tailscale), apres verification du certificat en https. */
  private finish(req: ClientRequest, body?: string) {
    if (req.protocol === "https:" && this.conf.cert) endWhenPinned(req, this.conf.cert, body)
    else req.end(body)
  }

  private post(path: string, body: unknown): Promise<number> {
    const u = this.url(path)
    const data = JSON.stringify(body ?? {})
    return new Promise((resolve) => {
      const req = this.open(
        u,
        { method: "POST", timeout: 20_000, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } },
        (res) => {
          res.resume()
          res.on("end", () => resolve(res.statusCode ?? 0))
        }
      )
      req.on("timeout", () => req.destroy(new Error("delai depasse")))
      req.on("error", () => resolve(0))
      this.finish(req, data)
    })
  }

  /** Flux du coeur : tous ses evenements, et les commandes destinees a ce PC. Rouvert seul s'il tombe. */
  private async loop() {
    while (this.running) {
      await new Promise<void>((done) => {
        const u = this.url("/events", "&pc=1")
        const req = this.open(u, { headers: { accept: "text/event-stream" } }, (res) => {
          if (res.statusCode !== 200) {
            res.resume()
            return done()
          }
          this.current = res
          let buffer = ""
          let idle: ReturnType<typeof setTimeout> | null = null
          // Le coeur donne signe de vie toutes les 25 s : au-dela d'une minute de silence, la liaison est morte.
          const alive = () => {
            if (idle) clearTimeout(idle)
            idle = setTimeout(() => res.destroy(), 60_000)
          }
          alive()
          res.setEncoding("utf8")
          res.on("data", (chunk: string) => {
            alive()
            buffer += chunk
            let at: number
            while ((at = buffer.indexOf("\n\n")) >= 0) {
              const block = buffer.slice(0, at)
              buffer = buffer.slice(at + 2)
              const line = block.split("\n").find((l) => l.startsWith("data:"))
              if (!line) continue
              try {
                this.receive(JSON.parse(line.slice(5)))
              } catch {
                /* evenement illisible */
              }
            }
          })
          res.on("close", () => {
            if (idle) clearTimeout(idle)
            done()
          })
        })
        req.on("error", () => done())
        this.finish(req)
      })
      this.current = null
      if (this.online) {
        this.online = false
        this.emit({ type: "notice", level: "error", message: "Liaison avec le serveur JARVIS perdue, je la rétablis." })
        this.emit({ type: "state", status: "error" })
      }
      if (!this.running) break
      await new Promise((r) => setTimeout(r, this.wait))
      this.wait = Math.min(this.wait * 2, 30_000)
    }
  }

  private receive(event: any) {
    if (event?.type === "hello") {
      const back = this.wait > 2000
      this.online = true
      this.wait = 2000
      this.emit({ type: "state", status: event.status === "thinking" ? "thinking" : "idle" })
      if (event.model) this.emit({ type: "model", name: String(event.model) })
      if (back) this.emit({ type: "notice", level: "info", message: "Liaison avec le serveur JARVIS rétablie." })
      return
    }
    if (event?.type === "pc_cmd") {
      const id = String(event.id ?? "")
      void runLocal(String(event.command ?? ""), Array.isArray(event.args) ? event.args.map(String) : []).then((r) =>
        this.post("/phone/result", { id, ok: r.ok, text: r.text.slice(0, 60_000) })
      )
      return
    }
    if (event && typeof event.type === "string") this.emit(event as JarvisEvent)
  }

  // ---------------------------------------------------------------- memes gestes que la session locale

  async send(text: string, voice = false) {
    const clean = String(text ?? "").trim()
    if (!clean) return
    if (!this.online) {
      this.emit({ type: "notice", level: "error", message: "Le serveur JARVIS ne répond pas : demande non transmise." })
      return
    }
    const code = await this.post("/send", { text: clean, voice })
    if (code !== 200) this.emit({ type: "notice", level: "error", message: `Le serveur JARVIS a refusé la demande (${code || "injoignable"}).` })
  }

  async sendFromPhone(text: string) {
    await this.post("/send", { text, phone: true, voice: true })
  }

  /** Travail confie au cerveau avec sa consigne (photo de l'atelier, courrier) : la consigne part telle quelle. */
  async delegate(_label: string, prompt: string, _from?: string) {
    await this.send(prompt)
  }

  async interrupt() {
    await this.post("/interrupt", {})
  }

  /** « Jarvis » entendu : le cerveau du coeur se tient pret. */
  touch() {
    void this.post("/warm", { voice: true })
  }

  /**
   * Notification de ce PC (photo de la sentinelle, alerte du PC fixe) : le telephone est relie au coeur,
   * c'est lui qui la remet. Les boutons sont transmis par leur nom ; le coeur les refait a son adresse.
   */
  async forwardNotify(
    message: string,
    options: { title?: string; priority?: number; tags?: string[]; image?: Buffer; actions?: { label: string; url: string }[] }
  ): Promise<boolean> {
    const actions = (options.actions ?? [])
      .map((a) => ({ label: a.label, action: /[?&]a=([a-z-]+)/.exec(a.url)?.[1] ?? "" }))
      .filter((a) => a.action && a.action !== "notify")
    const code = await this.post("/pc/notify", {
      message,
      title: options.title,
      priority: options.priority,
      tags: options.tags,
      image: options.image ? options.image.toString("base64") : undefined,
      actions
    })
    return code === 200
  }

  // Le coeur tient lui-meme ses alarmes, sa sentinelle et son contexte : rien a faire ici.
  setAlarms(_alarms: unknown) {}
  setSentinel(_sentinel: unknown) {}
  setSnooze(_snooze: unknown) {}
  setCpuLoad(_load: number) {}
  setBattery(..._args: unknown[]) {}
  setPhoneContext(_event: unknown, _detail?: unknown) {}
  async runRoutine(routine: { name?: string }) {
    if (routine?.name) await this.send(`Lance la routine « ${routine.name} ».`)
  }
}
