import { readFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { JarvisEvent } from "../shared/types"
import { actionUrl } from "./mobile"
import { notify, notifyTopic, type NotifyAction } from "./notify"
import { remoteSentinel, remoteStatus } from "./remote"

const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "sentinel")
const STATE = join(DIR, "state.json")

export type SentinelWhere = "local" | "fix" | "all"

/**
 * Mode sentinelle : surveillance webcam pendant l'absence de monsieur.
 * Ici, c'est l'interface qui analyse la webcam ; sur fix, un script dedie.
 * Chaque mouvement envoie une photo sur le telephone.
 */
export class Sentinel {
  private local = false
  private fix = false
  private lastShot = 0

  constructor(private readonly emit: (event: JarvisEvent) => void) {
    // Une sentinelle armee survit au redemarrage de JARVIS (mise a jour, panne,
    // relance automatique) : sans cela, la surveillance s'arretait sans prevenir.
    try {
      const saved = JSON.parse(readFileSync(STATE, "utf8"))
      this.local = saved?.local === true
      this.fix = saved?.fix === true
    } catch {
      /* jamais armee */
    }
  }

  state() {
    return { local: this.local, fix: this.fix }
  }

  private save() {
    void mkdir(DIR, { recursive: true })
      .then(() => writeFile(STATE, JSON.stringify(this.state()), "utf8"))
      .catch(() => {})
  }

  async arm(where: SentinelWhere): Promise<string> {
    const results: string[] = []
    if (where !== "fix") {
      this.local = true
      this.emit({ type: "sentinel", active: true })
      results.push("Sentinelle de la tablette armee, surveillance dans 20 secondes.")
    }
    // « Partout » : le PC fixe seulement si son agent repond ; demande explicite : on dit pourquoi.
    if (where === "fix" || (where === "all" && (await remoteStatus()))) {
      const message = await remoteSentinel(true, await notifyTopic())
      this.fix = /armee/.test(message)
      results.push(message)
    }
    this.save()
    void notify(results.join(" "), { title: "Sentinelle activee", tags: ["shield"] })
    return results.join(" ")
  }

  async disarm(): Promise<string> {
    const results: string[] = []
    if (this.local) {
      this.local = false
      this.emit({ type: "sentinel", active: false })
      results.push("Sentinelle de la tablette desactivee.")
    }
    const remote = await remoteSentinel(false, "")
    if (remote) results.push(remote)
    this.fix = false
    this.save()
    return results.join(" ") || "Aucune sentinelle n'etait active."
  }

  /** Monsieur reconnu par la webcam : la sentinelle se desactive et l'accueille. */
  async ownerBack() {
    if (!this.local) return
    const message = await this.disarm()
    this.emit({ type: "ack", text: "Bon retour, monsieur. Je vous ai reconnu, la sentinelle est desactivee." })
    this.emit({ type: "notice", level: "info", message })
    void notify("Vous avez ete reconnu devant le PC : sentinelle desactivee.", { title: "Bon retour", tags: ["wave"] })
  }

  /** Photo prise par l'interface quand la webcam de ce PC detecte un mouvement. */
  async localShot(jpeg: Buffer, note?: string) {
    if (!this.local || Date.now() - this.lastShot < 60_000) return
    this.lastShot = Date.now()
    await mkdir(DIR, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, "-")
    await writeFile(join(DIR, `alerte-${stamp}.jpg`), jpeg)
    const actions: NotifyAction[] = []
    const off = actionUrl("sentinel-off")
    const deter = actionUrl("deter")
    if (off) actions.push({ label: "Desactiver", url: off, kind: "http" })
    if (deter) actions.push({ label: "Avertir l'intrus", url: deter, kind: "http" })
    void notify(`Mouvement detecte devant la tablette.${note ? ` ${note}` : ""}`, {
      title: "Sentinelle : intrusion",
      priority: 5,
      tags: ["rotating_light"],
      image: jpeg,
      actions
    })
    this.emit({ type: "notice", level: "error", message: "Sentinelle : mouvement detecte, photo envoyee sur le telephone." })
    this.emit({ type: "ack", text: "Presence detectee. Vous etes filme, et le proprietaire est prevenu." })
  }

  /** Bouton « Avertir l'intrus » : JARVIS parle fort sur ce PC. */
  deter(): string {
    this.emit({ type: "ack", text: "Attention. Cette piece est sous surveillance. Votre image a ete transmise au proprietaire. Quittez les lieux immediatement." })
    return "Avertissement prononce."
  }
}

/**
 * Sentinelle vue du coeur (serveur, sans webcam) : la vraie sentinelle est celle
 * du PC JARVIS, relie en client. Le coeur lui transmet les ordres ; le PC arme
 * sa webcam (et celle du PC fixe), et ses photos d'alerte remontent au coeur,
 * qui les envoie sur le telephone.
 */
export class RemoteSentinel {
  private known = { local: false, fix: false }

  private async pc(args: string[]): Promise<string> {
    const { pcCommand } = await import("./mobile")
    const r = await pcCommand("sentinelle", args, 60_000)
    if (!r.ok) return `Sentinelle : la tablette ne repond pas (${r.text || "injoignable"}).`
    return r.text
  }

  state() {
    return this.known
  }

  /** Etat reel, demande au PC. */
  async refresh(): Promise<{ local: boolean; fix: boolean }> {
    const text = await this.pc(["etat"])
    this.known = { local: /(?:tablette|ce PC) : sentinelle armee/.test(text), fix: /PC fixe : sentinelle armee/.test(text) }
    return this.known
  }

  async arm(where: SentinelWhere): Promise<string> {
    const text = await this.pc(["on", where === "local" ? "ici" : where === "fix" ? "fix" : "partout"])
    if (/armee/.test(text)) this.known = { local: where !== "fix" || this.known.local, fix: where !== "local" && /fixe armee/.test(text) }
    return text
  }

  async disarm(): Promise<string> {
    const text = await this.pc(["off"])
    if (!/ne repond pas/.test(text)) this.known = { local: false, fix: false }
    return text
  }

  async deter(): Promise<string> {
    return this.pc(["avertir"])
  }

  async ownerBack() {}

  async localShot() {}
}
