import { randomBytes } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import type { JarvisApp, JarvisEvent } from "../shared/types"
import { parsePanel } from "../shared/panel"
import type { Alarm, Repeat } from "./alarms"
import { repeatText } from "./alarms"
import type { RebuildResult } from "./rebuild"
import { MCP_JS } from "./mcp-source"

/** Lit un panneau depuis un fichier (JSON trop long pour la ligne de commande). */
async function readPanelFile(path: string | undefined): Promise<string> {
  if (!path) return ""
  try {
    // PowerShell écrit un BOM UTF-8 par défaut : il ferait échouer JSON.parse.
    return (await readFile(path, "utf8")).replace(/^﻿/, "").trim()
  } catch {
    return ""
  }
}

/** Dossier de la passerelle locale, lisible par l'agent via son outil shell. */
export const UI_BIN = join(
  process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
  "Jarvis",
  "bin"
)
export const UI_CLI = join(UI_BIN, "jarvis-ui.cmd")
/** Serveur MCP : les memes commandes en appel direct pour le cerveau, sans shell. */
export const UI_MCP = join(UI_BIN, "jarvis-mcp.cjs")

const APPS = new Set<JarvisApp>([
  "notepad",
  "explorer",
  "calculator",
  "terminal",
  "monitor",
  "skills",
  "mirror",
  "panel",
  "player",
  "dashboard",
  "globe",
  "fixscreen"
])

const LABELS: Record<JarvisApp, string> = {
  notepad: "Bloc-notes",
  explorer: "Explorateur",
  calculator: "Calculatrice",
  terminal: "Terminal",
  monitor: "Moniteur",
  skills: "Capacites",
  mirror: "Fenetres Windows",
  panel: "Projection",
  player: "Lecteur audio",
  dashboard: "Tableau de bord",
  globe: "Globe",
  fixscreen: "Ecran du PC fixe"
}

const MAX_BODY = 2 * 1024 * 1024

const CLI_JS = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const CONFIG = path.join(__dirname, 'bridge.json')
const [command, ...args] = process.argv.slice(2)

if (!command) {
  console.error('usage: jarvis-ui <open|close|notepad|explorer|calc|terminal|monitor|skills|mirror|panel|rebuild> [args]')
  process.exit(2)
}

let config
try {
  config = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
} catch (error) {
  console.error('JARVIS: passerelle introuvable. Lancez JARVIS.')
  process.exit(1)
}

const body = JSON.stringify({ command, args })
const req = http.request(
  {
    host: '127.0.0.1',
    port: config.port,
    path: '/ui',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
      'x-jarvis-token': config.token
    }
  },
  (res) => {
    let out = ''
    res.on('data', (chunk) => (out += chunk))
    res.on('end', () => {
      if (res.statusCode !== 200) {
        console.error(out || 'HTTP ' + res.statusCode)
        process.exit(1)
      }
      if (!out.trim()) return
      try {
        const parsed = JSON.parse(out)
        console.log(parsed.message || out.trim())
      } catch (error) {
        console.log(out.trim())
      }
    })
  }
)
req.on('error', (error) => {
  console.error('JARVIS hors ligne: ' + error.message)
  process.exit(1)
})
req.end(body)
`

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0

    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error("charge utile trop volumineuse"))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function isApp(value: unknown): value is JarvisApp {
  return typeof value === "string" && APPS.has(value as JarvisApp)
}

/**
 * Passerelle HTTP locale : permet à l'agent (via son outil shell) d'ouvrir et
 * de manipuler les fenêtres holographiques de JARVIS. Écoute sur 127.0.0.1
 * uniquement, avec un jeton propre à la session.
 */
export class UiBridge {
  private server: Server | null = null
  private port = 0
  private readonly token = randomBytes(18).toString("hex")
  private sentinel: import("./sentinel").Sentinel | null = null

  setSentinel(sentinel: import("./sentinel").Sentinel) {
    this.sentinel = sentinel
  }

  constructor(
    private readonly emit: (event: JarvisEvent) => void,
    /** Recompile le projet ; renvoie les erreurs sans rien casser si ça échoue. */
    private readonly onRebuild?: () => Promise<RebuildResult>,
    /** Redémarre l'application (appelé seulement après une compilation réussie). */
    private readonly onRestart?: () => void,
    /** Gestionnaire d'alarmes, pour les cas que l'analyse locale ne couvre pas. */
    private readonly alarms?: {
      add: (at: number, label: string, repeat?: Repeat | boolean) => Promise<Alarm>
      list: () => Alarm[]
      clear: () => Promise<number>
    }
  ) {}

  async start() {
    this.server = createServer((req, res) => {
      // Une commande qui echoue repond toujours. Sans cela, l'appelant (et le cerveau
      // derriere lui) attendait jusqu'a son propre delai : « ha etat » sans Home
      // Assistant relie restait muette une minute et demie.
      this.handle(req, res).catch((error) => {
        if (res.writableEnded) return
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ ok: false, message: `La commande a echoue : ${error instanceof Error ? error.message : String(error)}` }))
      })
    })

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error)
      this.server!.once("error", onError)
      this.server!.listen(0, "127.0.0.1", () => {
        this.server!.off("error", onError)
        const address = this.server!.address()
        if (address && typeof address === "object") this.port = address.port
        resolve()
      })
    })

    await this.writeCli()
    console.log("[jarvis] passerelle interface:", `http://127.0.0.1:${this.port}`)
  }

  stop() {
    try {
      this.server?.close()
    } catch {
      /* ignore */
    }
  }

  private async writeCli() {
    await mkdir(UI_BIN, { recursive: true })
    await writeFile(
      join(UI_BIN, "bridge.json"),
      JSON.stringify({ port: this.port, token: this.token }, null, 2),
      "utf8"
    )
    await writeFile(join(UI_BIN, "jarvis-ui.js"), CLI_JS, "utf8")
    await writeFile(UI_MCP, MCP_JS, "utf8")
    await writeFile(
      UI_CLI,
      [
        "@echo off",
        "setlocal",
        // Le moteur de JARVIS lui-meme sert de Node (Electron en mode Node) :
        // rien a installer sur la machine. Un chemin avec accents (nom
        // d'utilisateur) demande la page de codes UTF-8 pour etre lu par cmd.exe.
        ...(/^[\x20-\x7e]+$/.test(process.execPath) ? [] : ["chcp 65001 >nul"]),
        "set ELECTRON_RUN_AS_NODE=1",
        `"${process.execPath}" "%~dp0jarvis-ui.js" %*`
      ].join("\r\n"),
      "utf8"
    )
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const done = (status: number, message: string) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ ok: status === 200, message }))
    }

    if (req.method !== "POST" || req.url !== "/ui") {
      done(404, "route inconnue")
      return
    }
    if (req.headers["x-jarvis-token"] !== this.token) {
      done(401, "jeton invalide")
      return
    }

    let raw = ""
    try {
      raw = await readBody(req, MAX_BODY)
    } catch (error: any) {
      done(400, error?.message ?? "lecture impossible")
      return
    }

    let payload: any
    try {
      payload = raw ? JSON.parse(raw) : {}
    } catch {
      done(400, "JSON invalide")
      return
    }

    const command = String(payload?.command ?? "").trim().toLowerCase()
    const args: string[] = Array.isArray(payload?.args) ? payload.args.map((arg: unknown) => String(arg)) : []

    switch (command) {
      case "open": {
        const app = args[0]
        if (!isApp(app)) {
          done(400, `application inconnue : ${app ?? "aucune"}`)
          return
        }
        this.emit({ type: "app_open", app })
        done(200, `Fenêtre ${LABELS[app]} ouverte.`)
        return
      }

      case "close": {
        const app = args[0]
        if (!isApp(app)) {
          done(400, `application inconnue : ${app ?? "aucune"}`)
          return
        }
        this.emit({ type: "app_close", app })
        done(200, `Fenêtre ${LABELS[app]} fermée.`)
        return
      }

      case "notepad": {
        const append = args.includes("--append")
        const text = args.filter((arg) => arg !== "--append").join(" ")
        this.emit({ type: "app_open", app: "notepad" })
        this.emit({ type: "notepad_set", text, append })
        done(200, `Bloc-notes ${append ? "complété" : "mis à jour"}.`)
        return
      }

      case "explorer": {
        const target = args.join(" ").trim()
        this.emit({ type: "app_open", app: "explorer" })
        this.emit({ type: "explorer_open", path: target || undefined })
        done(200, `Explorateur ouvert${target ? ` sur ${target}` : ""}.`)
        return
      }

      case "calc": {
        const expression = args.join(" ").trim()
        this.emit({ type: "app_open", app: "calculator" })
        this.emit({ type: "calc_eval", expression })
        done(200, `Calculatrice : ${expression || "prête"}.`)
        return
      }

      case "terminal": {
        const line = args.join(" ").trim()
        this.emit({ type: "app_open", app: "terminal" })
        this.emit({ type: "terminal_run", command: line })
        done(200, line ? "Commande transmise au terminal." : "Terminal ouvert.")
        return
      }

      case "monitor":
        this.emit({ type: "app_open", app: "monitor" })
        done(200, "Moniteur ouvert.")
        return

      /**
       * Projection : l'agent envoie le contenu à afficher, en JSON.
       *   jarvis-ui panel --file C:\...\p.json   (recommandé)
       *   jarvis-ui panel '{"title":"…","blocks":[…]}'
       */
      case "panel":
      case "projection": {
        const raw = args[0] === "--file" ? await readPanelFile(args[1]) : args.join(" ")
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          done(400, "JSON invalide. Attendu : {\"title\":\"…\",\"blocks\":[…]}")
          return
        }
        const panel = parsePanel(parsed)
        if (!panel) {
          done(400, "Panneau refusé : il faut au moins un « title » et un tableau « blocks ».")
          return
        }
        this.emit({ type: "panel_show", panel })
        done(200, `Projection « ${panel.title} » affichée (${panel.blocks.length} blocs).`)
        return
      }

      // Miroir d'une fenêtre Windows : flux vidéo dans un cadre JARVIS.
      case "mirror":
      case "fenetre": {
        const match = args.join(" ").trim()
        this.emit({ type: "mirror_open", match: match || undefined })
        done(200, match ? `Fenêtre « ${match} » projetée dans l'interface.` : "Sélecteur de fenêtres ouvert.")
        return
      }

      // Lecteur audio : ouvre le lecteur, eventuellement dans un dossier precis.
      case "player":
      case "musique": {
        const folder = args.join(" ").trim() || undefined
        this.emit({ type: "player_open", folder })
        done(200, folder ? `Lecteur ouvert sur ${folder}.` : "Lecteur audio ouvert.")
        return
      }

      // Alarmes : pose, liste, annulation.
      case "alarm": {
        if (!this.alarms) {
          done(500, "alarmes indisponibles")
          return
        }
        const when = new Date(args[0] ?? "")
        if (Number.isNaN(when.getTime())) {
          done(400, "date invalide. Attendu : AAAA-MM-JJTHH:MM")
          return
        }
        const label = (args[1] ?? "Alarme").slice(0, 120)
        // Troisième argument facultatif : quotidien, semaine, lundi,mardi, 2h, 30min.
        const spec = (args[2] ?? "").trim().toLowerCase()
        let repeat: Repeat = {}
        if (/^(?:quotidien|quotidienne|daily|1|true)$/.test(spec)) {
          repeat = { daily: true }
        } else if (/^semaine$/.test(spec)) {
          repeat = { weekdays: [1, 2, 3, 4, 5] }
        } else if (spec) {
          const every = /^(\d{1,3})\s*(min|mn|minutes?|h|heures?)$/.exec(spec)
          const names = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"]
          const days = spec
            .split(/[,\s]+/)
            .filter(Boolean)
            .map((word) => names.findIndex((name) => name === word || name.startsWith(word) || word.startsWith(name.slice(0, 3))))
            .filter((day) => day >= 0)
          if (every) {
            const count = Number.parseInt(every[1], 10)
            repeat = { everyMs: count * (/^(?:h)/.test(every[2]) ? 3_600_000 : 60_000) }
          } else if (days.length) {
            repeat = { weekdays: [...new Set(days)].sort((a, b) => a - b) }
          } else {
            done(400, "répétition invalide. Attendu : quotidien, semaine, lundi,mardi, 2h ou 30min")
            return
          }
        }
        const alarm = await this.alarms.add(when.getTime(), label, repeat)
        const extra = repeatText(alarm)
        done(200, `Alarme posée : ${alarm.label}, ${when.toLocaleString("fr-FR")}.${extra ? ` ${extra}` : ""}`)
        return
      }

      case "alarms": {
        if (!this.alarms) {
          done(500, "alarmes indisponibles")
          return
        }
        if (/^(?:clear|efface|annule)$/i.test(args[0] ?? "")) {
          const count = await this.alarms.clear()
          done(200, `${count} alarme(s) effacée(s).`)
          return
        }
        const list = this.alarms.list()
        done(
          200,
          list.length
            ? list
                .map((a) => {
                  const repeat = repeatText(a)
                  return `${new Date(a.at).toLocaleString("fr-FR")} - ${a.label}${repeat ? ` (${repeat.replace(/^Rappel /, "").replace(/\.$/, "")})` : ""}`
                })
                .join("\n")
            : "Aucune alarme."
        )
        return
      }

      // Fait parler JARVIS avec toute la chaîne audio (essais, annonces).
      case "say":
      case "dis": {
        const line = args.join(" ").trim()
        if (!line) {
          done(400, "rien à dire")
          return
        }
        this.emit({ type: "ack", text: line.slice(0, 400) })
        done(200, "Énoncé.")
        return
      }

      case "skills":
      case "capacites":
        this.emit({ type: "app_open", app: "skills" })
        done(200, "Panneau des capacités ouvert.")
        return

      // Auto-évolution : recompile JARVIS puis le redémarre si tout passe.
      case "rebuild": {
        if (!this.onRebuild) {
          done(500, "recompilation indisponible")
          return
        }
        this.emit({ type: "notice", level: "info", message: "Recompilation en cours, monsieur…" })
        // Une exception ici laisserait l'appelant attendre indéfiniment.
        const result = await this.onRebuild().catch((error: unknown) => ({
          ok: false as const,
          stage: "build" as const,
          output: error instanceof Error ? error.message : String(error)
        }))
        if (!result.ok) {
          this.emit({ type: "notice", level: "error", message: `Recompilation refusée (${result.stage}).` })
          done(400, `ÉCHEC (${result.stage}) - corrige puis relance :\n${result.output}`)
          return
        }
        done(200, "Compilation réussie. JARVIS redémarre.")
        // Laisse la réponse partir avant de couper le process.
        setTimeout(() => this.onRestart?.(), 400)
        return
      }

      case "dashboard": {
        this.emit({ type: "dashboard_open" })
        done(200, "Tableau de bord ouvert.")
        return
      }

      // Briefing parle : meteo, agenda, mails, colis, PC fixe.
      case "briefing": {
        const { briefing } = await import("./briefing")
        const result = await briefing()
        this.emit({ type: "panel_show", panel: result.panel })
        done(200, result.speech)
        return
      }

      case "colis": {
        const { parcels, parcelPanel, parcelSpeech } = await import("./packages")
        const list = await parcels(true)
        this.emit({ type: "panel_show", panel: parcelPanel(list) })
        done(200, parcelSpeech(list))
        return
      }

      // PowerShell sur ce PC, compte rendu en texte : powershell "commande". Sert au cerveau quand il tourne sur le serveur
      // (jarvis pc powershell "..."), ou il n'a plus d'acces direct a Windows. Une minute au plus.
      case "powershell": {
        if (process.platform !== "win32") return done(400, "PowerShell n'existe que sur le PC : jarvis pc powershell \"...\"")
        const script = args.map(String).join(" ").trim()
        if (!script) return done(400, 'usage : powershell "Get-Process | Select -First 5"')
        const { execFile } = await import("node:child_process")
        const result = await new Promise<{ ok: boolean; text: string }>((resolve) => {
          execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " + script],
            { windowsHide: true, timeout: 60_000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
            (error, stdout, stderr) => {
              const out = [String(stdout ?? "").trim(), String(stderr ?? "").trim()].filter(Boolean).join("\n")
              resolve({ ok: !error, text: (out || (error ? error.message : "fait")).slice(0, 12_000) })
            }
          )
        })
        return done(result.ok ? 200 : 502, result.text)
      }

      // Commande executee sur le PC JARVIS relie au coeur : pc <commande> [arguments] (ses applis, son ecran, ses fichiers).
      case "pc":
      case "tablette": {
        const { pcCommand } = await import("./mobile")
        const rest = args.map(String)
        if (!rest.length) return done(400, "usage : pc <commande> [arguments], par exemple : pc launch steam")
        const r = await pcCommand(rest[0], rest.slice(1), /^(?:shell|launch|lance|creer|capture)/.test(rest[0]) ? 90_000 : 30_000)
        return done(r.ok ? 200 : 502, r.text)
      }

      // Camera du portail (sonnette) : portail direct [telephone|pc] | portail photo | portail etat
      case "portail":
      case "sonnette": {
        const gate = await import("./gate-cam")
        const { deviceUrl, pcCommand } = await import("./mobile")
        const sub = String(args[0] ?? "direct").toLowerCase()
        if (sub === "etat") {
          const g = await gate.findGate()
          if (!g) return done(404, "camera du portail introuvable dans Home Assistant")
          const battery = await gate.gateBattery()
          return done(200, `camera du portail reliee${battery !== null ? `, batterie ${battery} %` : ""}`)
        }
        if (sub === "photo") {
          const photo = await gate.gatePhoto(true)
          if (!photo) return done(502, "pas d'image de la camera du portail")
          const { notify } = await import("./notify")
          const live = deviceUrl("/portail")
          await notify("Le portail, à l'instant.", { title: "Portail", image: photo, ...(live ? { actions: [{ label: "Voir en direct", url: live, kind: "view" as const }] } : {}) })
          return done(200, "photo du portail envoyee sur le telephone")
        }
        const live = deviceUrl("/portail")
        if (!live) return done(502, "serveur des appareils inactif")
        const where = String(args[1] ?? "telephone").toLowerCase()
        const r = where.startsWith("pc")
          ? await pcCommand("powershell", [`Start-Process '${live}'`])
          : await gate.openGateOnPhone(live)
        return done(r.ok ? 200 : 502, r.ok ? `direct du portail ouvert sur ${where.startsWith("pc") ? "le PC" : "le telephone"}` : r.text)
      }

      // Agenda (iCloud, Google, agendas publies) : agenda [aujourd'hui | demain | semaine | mois | a venir]
      case "agenda": {
        const { parseAgenda, agendaPanel, agendaSpeech } = await import("./agenda")
        const { events } = await import("./calendar")
        const when = String(args.join(" ") || "a venir").toLowerCase()
        const span = parseAgenda(`qu'est-ce que j'ai ${when.replace(/^a venir$/, "comme rendez-vous ?")}`) ?? parseAgenda("est-ce que j'ai des rendez-vous ?")
        if (!span) return done(400, "usage : agenda [aujourd'hui | demain | semaine | mois]")
        const list = await events(span.from, span.to)
        this.emit({ type: "panel_show", panel: agendaPanel(list, span.label) })
        done(200, agendaSpeech(list, span.label))
        return
      }

      case "mails": {
        const { mailSummary } = await import("./mailsummary")
        const summary = await mailSummary(Number(args[0]) > 0 ? Number(args[0]) : 24)
        this.emit({ type: "panel_show", panel: summary.panel })
        done(200, `${summary.speech}\n${summary.text}`)
        return
      }

      // Memoire : memoire [liste] | memoire ajoute <texte> | memoire oublie <sujet> | memoire cherche <question>
      case "memoire": {
        const memory = await import("./memory")
        const sub = (args[0] ?? "liste").toLowerCase()
        const rest = args.slice(1).join(" ").trim()
        if (sub === "ajoute" && rest) done(200, await memory.remember(rest))
        else if (sub === "oublie" && rest) done(200, await memory.forget(rest))
        else if (sub === "cherche" && rest) done(200, (await memory.recall(rest)) ?? "Rien en memoire a ce sujet.")
        else {
          const list = await memory.listMemory()
          done(200, [list.speech, ...list.items].join("\n"))
        }
        return
      }

      // Home Assistant : ha token <jeton> | ha etat | ha liste | ha <action> <entite_id>
      case "ha": {
        const ha = await import("./ha")
        const sub = (args[0] ?? "etat").toLowerCase()
        if (sub === "token" && args[1]) {
          done(200, await ha.setToken(args[1], args[2]))
          return
        }
        if (sub === "liste" || sub === "list") {
          const list = await ha.states(true)
          done(200, list.map((s) => `${s.entity_id} | ${ha.nameOf(s)} | ${ha.stateFr(s)}`).join("\n"))
          return
        }
        if (["on", "off", "open", "close", "toggle"].includes(sub) && args[1]) {
          const entity = (await ha.states()).find((s) => s.entity_id === args[1])
          if (!entity) {
            done(404, `Entite inconnue : ${args[1]}`)
            return
          }
          if (ha.sensitive(entity)) {
            done(403, "Portail, serrure ou garage : seul monsieur peut confirmer cette action, a la voix ou depuis l'iPhone.")
            return
          }
          done(200, await ha.act(entity, sub as "on" | "off" | "open" | "close" | "toggle"))
          return
        }
        const result = await ha.overview()
        this.emit({ type: "panel_show", panel: result.panel })
        done(200, result.speech)
        return
      }

      case "abonnements":
      case "factures": {
        const { subscriptions, subscriptionsReply } = await import("./bills")
        const result = subscriptionsReply(await subscriptions(true))
        this.emit({ type: "panel_show", panel: result.panel })
        done(200, result.speech)
        return
      }

      // Adresse du domicile pour les temps de trajet.
      case "adresse": {
        const { setHome, getHome } = await import("./travel")
        const address = args.join(" ").trim()
        if (!address) {
          const home = await getHome()
          done(200, home ? `Domicile : ${home.address}` : "Aucune adresse enregistree.")
          return
        }
        done(200, await setHome(address))
        return
      }

      // Atelier : creation d'image / video sur le PC fixe.
      // creer image|visage|retouche|video [--image chemin] [--from id|last] [--label "consigne"] "prompt anglais"
      case "creer":
      case "atelier": {
        const { startForge, forgeList } = await import("./forge")
        const mode = (args[0] ?? "").toLowerCase()
        if (mode === "liste" || mode === "list" || !mode) {
          const list = (await forgeList()).slice(0, 10)
          done(200, list.length ? list.map((j) => `${j.id} [${j.mode}] ${j.status} : ${j.label}`).join("\n") : "Aucune creation pour l'instant.")
          return
        }
        if (!["image", "visage", "retouche", "video"].includes(mode)) {
          done(400, "mode inconnu : image, visage, retouche ou video")
          return
        }
        let image: string | undefined
        let from: string | undefined
        let label: string | undefined
        const words: string[] = []
        for (let i = 1; i < args.length; i++) {
          if (args[i] === "--image") image = args[++i]
          else if (args[i] === "--from") from = args[++i]
          else if (args[i] === "--label") label = args[++i]
          else words.push(args[i])
        }
        try {
          const source = image ? await readFile(image) : undefined
          const job = await startForge({ mode: mode as "image", prompt: words.join(" "), label, source, from })
          done(200, `Lance (${job.id}). La progression s'affiche a l'ecran et sur l'iPhone ; monsieur sera prevenu a la fin. Ne relance pas la commande.`)
        } catch (error) {
          done(400, `Atelier : ${error instanceof Error ? error.message : String(error)}`)
        }
        return
      }

      // Notification sur le telephone : l'appli JARVIS l'affiche (sans voix) ; ntfy n'est plus qu'un secours.
      case "notify": {
        const { send, notifyUrl } = await import("./notify")
        const message = args.join(" ").trim()
        if (!message) {
          done(200, `Les notifications s'affichent dans l'appli JARVIS du telephone. Secours ntfy (adresse secrete) : ${await notifyUrl()}`)
          return
        }
        const how = await send(message, { title: "JARVIS" })
        const said = {
          affichee: "Notification affichee sur le telephone.",
          attente: "Le telephone ne repond pas : la notification s'affichera des qu'il se reliera.",
          ntfy: "L'appli du telephone n'a pas confirme : notification envoyee par ntfy.",
          echec: "Envoi de la notification impossible."
        }[how]
        done(how === "echec" ? 502 : 200, said)
        return
      }

      // Notes de mise a jour : nouveautes [nombre de versions, 3 par defaut]
      case "nouveautes":
      case "nouveautés":
      case "versions": {
        const { releaseNotes } = await import("./notes")
        const count = Math.max(1, Math.min(10, Number(args[0]) || 3))
        const list = (await releaseNotes()).slice(0, count)
        if (!list.length) {
          done(200, "Aucune note de mise a jour pour l'instant.")
          return
        }
        const title = (note: { name?: string; date?: string }) => (note.name ? `Version ${note.name}` : "Version en préparation") + (note.date ? ` · ${note.date}` : "")
        this.emit({
          type: "panel_show",
          panel: {
            title: "NOUVEAUTÉS",
            subtitle: "Ce qui a changé, version par version",
            blocks: list.flatMap((note) => [{ type: "heading" as const, text: title(note) }, { type: "list" as const, items: note.items }])
          }
        })
        done(200, list.map((note) => `${title(note)}\n${note.items.map((item) => `- ${item}`).join("\n")}`).join("\n\n"))
        return
      }

      // Sentinelle webcam : on | off, avec cible facultative (ici | fix | partout).
      case "sentinelle":
      case "sentinel": {
        // Sur le serveur, pas de webcam : la sentinelle est celle du PC JARVIS, relie en client.
        if (process.platform !== "win32") {
          const { pcCommand } = await import("./mobile")
          const r = await pcCommand("sentinelle", args, 60_000)
          done(r.ok ? 200 : 500, r.ok ? r.text : `tablette injoignable : ${r.text}`)
          return
        }
        if (!this.sentinel) {
          done(500, "sentinelle indisponible")
          return
        }
        // Lecture seule : ou en est la surveillance, sans rien armer ni desarmer.
        if (/^(?:etat|état|status|statut)$/i.test(args[0] ?? "")) {
          const { remoteStatus } = await import("./remote")
          const here = this.sentinel.state().local
          const fix = await remoteStatus().catch(() => null)
          done(200, `tablette : ${here ? "sentinelle armee" : "sentinelle desarmee"} ; PC fixe : ${fix ? (fix.sentinel ? "sentinelle armee" : "sentinelle desarmee") : "injoignable"}`)
          return
        }
        // Bouton « Avertir l'intrus » d'une alerte, renvoye par le serveur.
        if (/^(?:avertir|deter)$/i.test(args[0] ?? "")) {
          done(200, this.sentinel.deter())
          return
        }
        const off = /^(?:off|stop|desactive|0)$/i.test(args[0] ?? "")
        const target = (args[1] ?? args[0] ?? "").toLowerCase()
        const where = target === "fix" ? "fix" : target === "ici" || target === "local" || target === "tablette" ? "local" : "all"
        done(200, off ? await this.sentinel.disarm() : await this.sentinel.arm(where))
        return
      }

      // Globe holographique, centre sur un lieu.
      case "globe": {
        const query = args.join(" ").trim()
        if (!query) {
          this.emit({ type: "app_open", app: "globe" })
          done(200, "Globe ouvert.")
          return
        }
        const { locate, placeSpeech } = await import("./globe")
        const place = await locate({ query, strict: false }).catch(() => null)
        if (!place) {
          done(404, `Lieu introuvable : ${query}`)
          return
        }
        this.emit({ type: "globe_focus", place })
        done(200, placeSpeech(place))
        return
      }

      // Reservations detectees dans Gmail (hotels, vols, trains...).
      case "reservations": {
        const { reservationReport } = await import("./reservations")
        try {
          done(200, await reservationReport())
        } catch (error) {
          done(500, `Lecture des reservations impossible : ${error instanceof Error ? error.message : String(error)}`)
        }
        return
      }

      // Acces a distance par navigateur (telephone, tablette, autre ordinateur) : les liens, a l'ecran.
      case "acces":
      case "accès":
      case "mobile": {
        // Sur un PC : une fenetre guide l'utilisateur (maison, puis Tailscale pas a pas, avec codes QR).
        if (process.platform === "win32") {
          const { openAccessWindow } = await import("./access")
          openAccessWindow()
          return done(200, "Fenetre « Acces a distance » ouverte a l'ecran : elle guide monsieur pas a pas (a la maison, puis partout avec Tailscale) et affiche les codes a scanner avec le telephone. Dis-lui simplement de suivre la fenetre.")
        }
        const { accessLinks, openLanAccess } = await import("./mobile")
        // A la maison, la page passe par la liaison chiffree du reseau local.
        await openLanAccess()
        const links = accessLinks()
        if (!links.lan && !links.tailscale) return done(503, "Acces a distance indisponible : ce PC n'a ni reseau local ni Tailscale.")
        this.emit({
          type: "panel_show",
          panel: {
            title: "ACCÈS À DISTANCE",
            subtitle: "JARVIS depuis un navigateur : téléphone, tablette, autre ordinateur",
            blocks: [
              ...(links.lan
                ? [
                    { type: "heading" as const, text: "À la maison (même réseau)" },
                    { type: "code" as const, text: links.lan },
                    { type: "text" as const, text: "La liaison est chiffrée avec le certificat de ce PC. Au premier accès, le navigateur affiche un avertissement : choisissez « Paramètres avancés », puis « Continuer ».", dim: true }
                  ]
                : []),
              { type: "heading" as const, text: "Partout (hors de chez vous)" },
              ...(links.tailscale
                ? [
                    { type: "code" as const, text: links.tailscale },
                    { type: "text" as const, text: "Par Tailscale, installé sur ce PC : installez-le aussi sur l'appareil qui se connecte, avec le même compte.", dim: true }
                  ]
                : [{ type: "text" as const, text: "Installez Tailscale (gratuit) sur ce PC et sur votre téléphone, avec le même compte, puis redemandez-moi l'accès à distance. JARVIS n'est jamais exposé directement sur internet.", dim: true }]),
              { type: "divider" as const },
              { type: "text" as const, text: "Ces liens contiennent votre clé d'accès : ne les partagez pas. Ils donnent le contrôle complet de JARVIS.", dim: true }
            ]
          }
        })
        return done(
          200,
          "Liens d'acces a distance affiches a l'ecran" +
            (links.lan ? ", pour la maison (liaison chiffree, avertissement du navigateur au premier acces)" : "") +
            (links.tailscale ? ", et pour l'exterieur par Tailscale." : ". Hors de la maison : il faut installer Tailscale sur ce PC et sur l'appareil.") +
            " Dis simplement a monsieur que les liens sont a l'ecran."
        )
      }

      // Meteo instantanee.
      case "meteo":
      case "weather": {
        // Ex. : meteo demain a l'ile de Re
        const { weatherReply } = await import("./globe")
        try {
          const result = await weatherReply(`meteo ${args.join(" ")}`.trim())
          if (result?.panel) this.emit({ type: "panel_show", panel: result.panel })
          done(200, result?.speech ?? "Meteo indisponible.")
        } catch (error) {
          done(500, `Meteo indisponible : ${error instanceof Error ? error.message : String(error)}`)
        }
        return
      }

      // Scenarios et routines : scenario liste | voir <nom> | supprimer <nom>
      //   | creer <nom> [--quand "phrase"]... puis, dans l'ordre, des gestes directs
      //     (--tel "ouvrir Tesla" | --pc "fix launch steam" | --attendre 2 | --dire "C'est fait.")
      //     ou des etapes en langage naturel (--etape "...")
      case "scenario":
      case "scenarios":
      case "scénario":
      case "scénarios":
      case "routine":
      case "routines": {
        const r = await import("./routines")
        const sub = String(args[0] ?? "liste").toLowerCase()
        if (sub === "liste" || sub === "list") return done(200, r.describeRoutines())
        const name = String(args[1] ?? "").trim()
        if (!name) return done(400, "nom de routine manquant")
        if (sub === "voir") {
          const found = r.findRoutine(name)
          return done(found ? 200 : 404, found ? `${found.name} : ${found.steps.map((s, i) => `${i + 1}) ${s}`).join(" ")}` : "routine inconnue")
        }
        if (sub === "supprimer" || sub === "delete") return done(200, (await r.deleteRoutine(name)) ? "routine supprimee" : "routine inconnue")
        if (sub === "creer" || sub === "create" || sub === "modifier") {
          const triggers: string[] = []
          const steps: string[] = []
          const direct: Record<string, string> = { "--tel": "@tel", "--pc": "@pc", "--attendre": "@attendre", "--dire": "@dire" }
          for (let i = 2; i < args.length; i++) {
            const flag = String(args[i])
            if (flag === "--quand" && args[i + 1]) triggers.push(String(args[++i]))
            else if (flag === "--etape" && args[i + 1]) steps.push(String(args[++i]))
            else if (direct[flag] && args[i + 1] !== undefined) steps.push(`${direct[flag]} ${String(args[++i]).trim()}`)
          }
          if (!steps.length) return done(400, "au moins une etape est necessaire (--tel, --pc, --attendre, --dire ou --etape)")
          const problem = steps.map((s) => r.stepProblem(s)).find(Boolean)
          if (problem) return done(400, problem)
          const routine = { name, triggers, steps }
          await r.saveRoutine(routine)
          const where = !r.isDirect(routine)
            ? "routine reflechie : tu en joueras les etapes toi-meme"
            : steps.some((s) => s.startsWith("@pc"))
              ? "scenario instantane, joue par le PC sans reflexion"
              : "scenario instantane, copie sur le telephone : il s'y joue seul, meme sans le PC"
          const phrases = r.triggerPhrases(routine)
          if (!phrases.length) return done(200, `« ${name} » enregistre, mais aucune phrase ne le declenche : ajoute --quand "phrase d'au moins quatre lettres"`)
          return done(200, `« ${name} » enregistre (${steps.length} etapes, ${where}). Phrases qui le declenchent : ${phrases.map((p) => `« ${p} »`).join(", ")}${r.isDirect(routine) ? " (dites telles quelles ; une phrase plus longue qui les contient ne le declenche pas)" : ""}`)
        }
        if (sub === "jouer" || sub === "play" || sub === "lancer") {
          const found = r.findRoutine(name)
          if (!found) return done(404, "scenario inconnu")
          if (!r.isDirect(found)) return done(400, "routine reflechie : joue ses etapes toi-meme, dans l'ordre")
          const { phoneCommand } = await import("./mobile")
          const failed = await r.runDirect(found, { phone: phoneCommand, say: (text) => this.emit({ type: "assistant_end", id: `sc_${Date.now()}`, text }) })
          return done(failed ? 502 : 200, failed ? `scenario interrompu : ${failed}` : `scenario « ${found.name} » joue`)
        }
        return done(400, "sous-commande inconnue : liste, voir, creer, jouer, supprimer")
      }

      // Ordinateurs pilotables
      case "machines": {
        const { machines, machineOnline } = await import("./machines")
        const list = await machines()
        const lines = await Promise.all(
          list.map(async (m) => {
            const online = await machineOnline(m)
            // Muet ne veut pas dire eteint : la raison exacte est donnee, pour ne pas envoyer monsieur sur une fausse piste.
            let why = ""
            if (!online && m.id === "fix") {
              const { remotePresence } = await import("./remote")
              why = ` (${(await remotePresence().catch(() => null))?.detail ?? "raison inconnue"})`
            }
            return `${m.id} : ${m.name} (${m.kind === "local" ? "ce PC, ou tourne JARVIS" : "PC distant"}) ${online ? "en ligne" : "hors ligne"}${why} ; noms : ${m.aliases.join(", ")}`
          })
        )
        return done(200, lines.join("\n"))
      }

      // Hologramme autour du coeur : holo <voiture|maison|pc|globe|controle|aucun> ["TITRE"]
      //   [--champ "LIBELLE=valeur|precision!ton"]... [--actif coffre,portes] [--niveau 78] [--lat 45.7 --lon 4.8]
      case "holo":
      case "hologramme": {
        const raw = String(args[0] ?? "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "")
        const scene = /^(?:voiture|tesla|auto)$/.test(raw) ? "voiture" : /^(?:maison|domicile)$/.test(raw) ? "maison" : /^(?:pc|fixe|ordinateur)$/.test(raw) ? "pc" : /^(?:globe|terre|carte)$/.test(raw) ? "globe" : /^(?:controle|systemes|salle)$/.test(raw) ? "controle" : /^(?:aucun|fin|stop|off)$/.test(raw) ? "aucun" : ""
        if (!scene) return done(400, "scene inconnue : voiture, maison, pc, globe, controle ou aucun")
        const holo: import("../shared/types").HoloScene = { scene, fields: [] }
        for (let i = 1; i < args.length; i++) {
          const a = String(args[i])
          const next = () => String(args[++i] ?? "")
          if (a === "--champ") {
            const [left, tone] = next().split("!")
            const [k, rest = ""] = left.split("=")
            const [v, sub] = rest.split("|")
            if (k && v && holo.fields!.length < 4) holo.fields!.push({ k: k.trim().slice(0, 18), v: v.trim().slice(0, 16), sub: sub?.trim().slice(0, 24), tone: tone === "warn" || tone === "bad" || tone === "ok" ? tone : undefined })
          } else if (a === "--actif") holo.active = next().split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 8)
          else if (a === "--niveau") holo.level = Math.max(0, Math.min(100, Number(next()) || 0))
          else if (a === "--lat") holo.lat = Number(next())
          else if (a === "--lon") holo.lon = Number(next())
          else if (!a.startsWith("--") && !holo.title) holo.title = a.slice(0, 40)
        }
        this.emit({ type: "holo", holo })
        done(200, scene === "aucun" ? "Hologramme referme." : `Hologramme « ${scene} » projete sur le telephone (${holo.fields!.length} valeurs).`)
        return
      }

      // Pilotage du Galaxy Z Fold : telephone <action> [arguments...]
      // Lieux nommés de monsieur (itinéraires sans le cerveau) : lieu ajoute "Mamie" "12 rue ..., Ville" | lieu liste | lieu supprime "Mamie"
      case "lieu":
      case "lieux": {
        const places = await import("./places")
        const sub = String(args[0] ?? "liste").toLowerCase()
        if (/^(?:ajoute|ajouter|add|enregistre)$/.test(sub)) {
          // --waze : le lieu est deja enregistre dans Waze sous ce nom, aucune adresse a donner.
          const inWaze = args.some((a) => /^--?waze$/i.test(String(a)))
          const plainArgs = args.slice(1).map(String).filter((a) => !/^--?waze$/i.test(a))
          const name = String(plainArgs[0] ?? "").trim()
          const address = String(plainArgs[1] ?? "").trim()
          if (!name || (!inWaze && address.length < 4)) return done(400, 'usage : lieu ajoute "Mamie" "12 rue des Lilas, 75011 Paris" ["autre nom"...]   ou, s\'il est deja dans Waze : lieu ajoute "Mamie" --waze')
          const saved = await places.addPlace(name, address, plainArgs.slice(inWaze ? 1 : 2), inWaze)
          if (inWaze) return done(200, `${saved.name} enregistré comme lieu de Waze : « aller chez ${saved.name} » ouvrira Waze sur ce nom. Le téléphone le connaîtra à sa prochaine liaison.`)
          return done(200, saved.found ? `${saved.name} enregistré : ${saved.found}. Le téléphone le connaîtra à sa prochaine liaison.` : `${saved.name} enregistré, mais l'adresse n'a pas été localisée (« ${saved.address} ») : le navigateur la cherchera. Redonne une adresse complète avec la ville pour un départ direct.`)
        }
        if (/^(?:supprime|retire|efface|oublie)$/.test(sub)) {
          const gone = await places.removePlace(String(args[1] ?? ""))
          return done(gone ? 200 : 404, gone ? `${gone.name} retiré des lieux.` : `aucun lieu de ce nom.\n${await places.placesText()}`)
        }
        return done(200, await places.placesText())
      }

      // Liste de choses à faire de monsieur : todo ajoute "..." | todo liste | todo fait <n ou mots> | defait | supprime | reporte <n ou mots> "quand"
      case "todo":
      case "taches":
      case "afaire": {
        const todo = await import("./todo")
        const sub = String(args[0] ?? "liste").toLowerCase()
        const rest = args.slice(1).map(String)
        const items = await todo.todoItems()
        if (/^(?:ajoute|ajouter|add|note)$/.test(sub)) {
          const added = todo.todoFromTyped(rest.join(" "))
          if (!added) return done(400, 'usage : todo ajoute "appeler monsieur X demain"')
          await todo.addTodo(added)
          return done(200, `${todo.spokenAdded(added)}\n${todo.todoText(await todo.todoItems())}`)
        }
        if (/^(?:fait|coche|done|defait|decoche|supprime|retire|efface|reporte|deplace)$/.test(sub)) {
          const undo = /^(?:defait|decoche)$/.test(sub)
          // Une tâche à décocher se cherche parmi les tâches cochées ; les autres parmi celles qui restent.
          const pool = undo ? items.filter((t) => t.done).map((t) => ({ ...t, done: undefined })) : items
          const target = todo.matchTodo(rest[0] ?? "", pool)
          if (!target) return done(404, `aucune tâche ne correspond à « ${rest[0] ?? ""} » (ou plusieurs) : donne son numéro.\n${todo.todoText(items)}`)
          if (/^(?:reporte|deplace)$/.test(sub)) {
            const when = todo.parseWhen(rest.slice(1).join(" "))
            if (!when.due) return done(400, 'usage : todo reporte "les courses" "samedi"')
            await todo.moveTodo(target.id, when)
          } else if (/^(?:supprime|retire|efface)$/.test(sub)) await todo.removeTodo(target.id)
          else await todo.setTodoDone(target.id, !undo)
          return done(200, `fait : ${target.text}\n${todo.todoText(await todo.todoItems())}`)
        }
        return done(200, todo.todoText(items))
      }

      case "telephone":
      case "phone":
      case "tel": {
        const { phoneCommand } = await import("./mobile")
        const action = String(args[0] ?? "").toLowerCase()
        if (!action) return done(400, "action manquante (ecran, toucher, ecrire, ouvrir, media...)")
        // Ligne de commande du telephone et reglages en une commande : traites ici, par ADB, sans passer par l'ecran.
        if (["shell", "bascule", "basculer", "service", "luminosite"].includes(action)) {
          const sh = await import("./phone-shell")
          const rest = args.slice(1).map(String)
          const wanted = (word: string) => (/^(on|oui|1|active|activer|allume)$/i.test(word) ? true : /^(off|non|0|coupe|couper|eteins|desactive|desactiver)$/i.test(word) ? false : null)
          if (action === "bascule" || action === "basculer") {
            const on = wanted(rest[1] ?? "")
            if (!rest[0] || on === null) return done(400, `usage : telephone bascule <${sh.TOGGLE_NAMES.join("|")}> on|off`)
            const r = await sh.phoneToggle(rest[0].toLowerCase(), on)
            return done(r.ok ? 200 : 502, r.text)
          }
          if (action === "service") {
            const on = wanted(rest[rest.length - 1] ?? "")
            const label = rest.slice(0, -1).join(" ").trim()
            if (!label || on === null) return done(400, 'usage : telephone service "Voice Access" on|off')
            const r = await sh.phoneService(label, on)
            return done(r.ok ? 200 : 502, r.text)
          }
          if (action === "luminosite") {
            const percent = Number(String(rest[0] ?? "").replace("%", ""))
            if (!Number.isFinite(percent) || rest[0] === undefined) return done(400, "usage : telephone luminosite <0 a 100>")
            const r = await sh.phoneBrightness(percent)
            return done(r.ok ? 200 : 502, r.text)
          }
          const sub = (rest[0] ?? "").toLowerCase()
          if (!sub || sub === "etat") return done(200, await sh.shellStatus())
          const address = /(\d{1,3}(?:\.\d{1,3}){3}:\d{2,5})/
          const screen = async () => (await phoneCommand("ecran", [], 25_000)).text
          if (sub === "associer") {
            // Sans argument, l'adresse et le code sont lus sur l'ecran du telephone (fenetre « Associer l'appareil avec un code d'association »).
            let where = rest[1] ?? ""
            let code = rest[2] ?? ""
            if (!where || !code) {
              const text = await screen()
              where = address.exec(text)?.[1] ?? ""
              code = /(?<!\d)(\d{6})(?!\d)/.exec(text.replace(where, ""))?.[1] ?? ""
              if (!where || !code) {
                return done(502, "fenetre d'association introuvable a l'ecran du telephone : monsieur doit ouvrir Parametres > Options de developpement > Debogage sans fil > « Associer l'appareil avec un code d'association », puis redemander")
              }
            }
            const paired = await sh.shellPair(where, code)
            if (!paired.ok) return done(502, paired.text)
            // La fenetre se referme : l'ecran « Debogage sans fil » donne l'adresse et le port ou se relier.
            await new Promise((r) => setTimeout(r, 2500))
            const main = address.exec(await screen())?.[1]
            if (!main) return done(200, `${paired.text} ; il reste : telephone shell armer (ecran « Debogage sans fil » affiche sur le telephone)`)
            const armed = await sh.shellArm(main)
            return done(armed.ok ? 200 : 502, `${paired.text} ; ${armed.text}`)
          }
          if (sub === "armer") {
            // « usb » : telephone branche sur ce PC, debogage USB actif. Sinon l'adresse du debogage sans fil, lue a l'ecran si elle n'est pas donnee.
            const where = rest[1] ?? address.exec(await screen())?.[1] ?? ""
            if (!where) return done(502, "adresse du debogage sans fil introuvable : l'ecran « Debogage sans fil » doit etre affiche sur le telephone (ou donner adresse:port)")
            const armed = await sh.shellArm(where)
            return done(armed.ok ? 200 : 502, armed.text)
          }
          const r = await sh.shellRun(rest.join(" "))
          return done(r.ok ? 200 : 502, r.out || (r.ok ? "fait" : "echec sans message"))
        }
        const slow = /^(?:attendre|ouvrir|lancer|ecran|screen)$/.test(action)
        // « oreille essai » : le telephone transcrit lui-meme chaque son d'essai, cela prend une a deux minutes.
        const trial = action === "oreille" && /^essais?$/i.test(String(args[1] ?? ""))
        const result = await phoneCommand(action, args.slice(1).map(String), trial ? 240_000 : slow ? 40_000 : 25_000)
        done(result.ok ? 200 : 502, result.text)
        return
      }

      // Pointage visuel : entoure un element de l'ecran, guide pas a pas.
      case "point":
      case "pointer":
      case "montre": {
        const p = await import("./pointer")
        const sub = (args[0] ?? "").toLowerCase()
        if (sub === "next" || sub === "suivant") return done(200, await p.next())
        if (sub === "prev" || sub === "precedent") return done(200, await p.previous())
        if (sub === "stop" || sub === "clear" || sub === "fin") return done(200, p.clearPointer())
        if (sub === "status") return done(200, p.pointerStatus())
        if (sub === "--steps") {
          try {
            const { readFile } = await import("node:fs/promises")
            const data = JSON.parse((await readFile(String(args[1] ?? ""), "utf8")).replace(/^﻿/, ""))
            const steps = Array.isArray(data) ? data : data.steps
            done(200, await p.startWalk(String(data.title ?? "Guidage"), steps))
          } catch (error) {
            done(400, `parcours illisible : ${error instanceof Error ? error.message : String(error)}`)
          }
          return
        }
        const labelAt = args.indexOf("--label")
        const label = labelAt >= 0 ? args.slice(labelAt + 1).join(" ") : ""
        const body = labelAt >= 0 ? args.slice(0, labelAt) : args
        if (body[0] === "--xy") {
          const [x, y, w, h] = body.slice(1, 5).map(Number)
          if (![x, y].every(Number.isFinite)) return done(400, "coordonnees invalides")
          return done(200, await p.startWalk("Pointage", [{ label: label || "ici", x, y, w: w || 80, h: h || 40 }]))
        }
        const query = body.join(" ").trim()
        if (!query) return done(400, "que faut-il montrer ?")
        done(200, await p.startWalk("Pointage", [{ label: label || query, find: query }]))
        return
      }

      // Demander sur une zone : monsieur encadre, l'agent regarde.
      case "zone": {
        const { askAboutZone } = await import("./zone")
        void askAboutZone(args.join(" "))
        done(200, "Encadrez la zone à la souris (Échap pour annuler).")
        return
      }

      // Carte d'explication dessinee a l'ecran : note "titre" "texte" [--at "mot a souligner"]
      case "note":
      case "carte": {
        const { drawCard } = await import("./pointer")
        const atAt = args.indexOf("--at")
        const find = atAt >= 0 ? String(args[atAt + 1] ?? "") : undefined
        const rest = atAt >= 0 ? args.slice(0, atAt) : args
        if (rest.length < 2) return done(400, "usage : note \"titre\" \"texte\" [--at \"element\"]")
        done(200, await drawCard({ title: rest[0], text: rest.slice(1).join(" "), find, underline: Boolean(find) }))
        return
      }

      // Controle direct de l'ordinateur, avec l'anneau visuel avant chaque geste.
      case "click":
      case "dblclick":
      case "rightclick":
      case "move":
      case "type":
      case "key":
      case "scroll": {
        const { act } = await import("./pointer")
        const labelAt = args.indexOf("--label")
        const label = labelAt >= 0 ? args.slice(labelAt + 1).join(" ") : undefined
        const rest = labelAt >= 0 ? args.slice(0, labelAt) : [...args]
        const opts: { find?: string; x?: number; y?: number; text?: string; label?: string } = { label }
        const xyAt = rest.indexOf("--xy")
        if (xyAt >= 0) {
          opts.x = Number(rest[xyAt + 1])
          opts.y = Number(rest[xyAt + 2])
          rest.splice(xyAt, 3)
        }
        const atAt = rest.indexOf("--at")
        if (atAt >= 0) {
          opts.find = String(rest[atAt + 1] ?? "")
          rest.splice(atAt, 2)
        }
        if (command === "type" || command === "key" || command === "scroll") opts.text = rest.join(" ")
        else if (opts.x === undefined && !opts.find) opts.find = rest.join(" ").trim()
        if (command !== "type" && command !== "key" && command !== "scroll" && !opts.find && opts.x === undefined) {
          return done(400, "que faut-il viser ?")
        }
        done(200, await act(command as any, opts))
        return
      }

      // Capture d'ecran (vision).
      case "vision":
      case "screenshot": {
        const { captureScreen } = await import("./vision")
        try {
          const base64 = await captureScreen()
          done(200, `Capture prete (${Math.round(base64.length / 1024)} Ko base64).`)
        } catch (error) {
          done(500, `Capture echouee : ${error instanceof Error ? error.message : String(error)}`)
        }
        return
      }

      // Scenes / modes.
      case "scene":
      case "mode": {
        const { parseScene, activateScene, SCENES } = await import("./scenes")
        const name = args.join(" ").trim()
        if (!name) {
          done(200, "Scenes disponibles : " + SCENES.map((s) => s.id).join(", "))
          return
        }
        const scene = parseScene(`mode ${name}`) ?? SCENES.find((s) => s.id === name.toLowerCase())
        if (!scene) {
          done(400, `Scene inconnue : ${name}. Disponibles : ${SCENES.map((s) => s.id).join(", ")}`)
          return
        }
        const results = await activateScene(scene)
        done(200, `${scene.label} active.\n${results.join("\n")}`)
        return
      }

      // Presse-papiers : historique.
      case "clipboard":
      case "presse-papiers": {
        const { clipHistory, clipSearch } = await import("./clipboard")
        const query = args.join(" ").trim()
        const entries = query ? clipSearch(query) : clipHistory()
        if (!entries.length) {
          done(200, query ? "Rien trouve dans le presse-papiers." : "Historique vide.")
          return
        }
        const lines = entries.slice(0, 10).map((e, i) => `${i + 1}. ${e.text.slice(0, 80)}${e.text.length > 80 ? "..." : ""}`)
        done(200, lines.join("\n"))
        return
      }

      // Surveillance / watchdog.
      case "watch":
      case "surveillance": {
        const { listWatches, getAlerts } = await import("./watchdog")
        const sub = (args[0] ?? "").toLowerCase()
        if (sub === "alerts" || sub === "alertes") {
          const alerts = getAlerts(10)
          done(200, alerts.length ? alerts.map((a) => `[${a.type}] ${a.message}`).join("\n") : "Aucune alerte.")
          return
        }
        const watches = listWatches()
        done(200, watches.length ? watches.map((w) => `${w.label} (${w.url}) - dernier check: ${w.lastStatus ?? "jamais"}`).join("\n") : "Aucune surveillance active.")
        return
      }

      // Reglage guide de la voix : la voix de JARVIS (cle Fish Audio gratuite), la voix standard, ElevenLabs.
      case "voix":
      case "voice": {
        if (process.platform !== "win32") return done(400, "Le reglage guide de la voix se fait sur un PC ou JARVIS s'affiche.")
        const { openVoiceWindow } = await import("./voice-setup")
        openVoiceWindow()
        return done(200, "Fenetre « Ma voix » ouverte a l'ecran : elle guide monsieur pour activer la voix de JARVIS (creer la cle gratuite, la coller, l'essayer) ou en choisir une autre. Dis-lui simplement de suivre la fenetre.")
      }

      // Postes relies a ce JARVIS : les lister, en retirer un, choisir le connecteur pilote, tout revoquer.
      case "appareils":
      case "postes": {
        const { cfg, patchConfig } = await import("../core/config")
        const { getHosts, removeHost, useHost } = await import("./remote")
        const sub = (args[0] ?? "").toLowerCase()
        const name = args.slice(1).join(" ").trim()

        if (sub === "nouvelle-cle" || sub === "revoque" || sub === "révoque") {
          const { renewAccessKey } = await import("./mobile")
          if (!(await renewAccessKey())) return done(500, "Renouvellement impossible : l'acces des appareils n'est pas actif.")
          return done(200, "Cle d'acces renouvelee : tous les postes clients et tous les liens de navigateur deja donnes sont revoques. Il faudra les appairer de nouveau, et redemander l'acces a distance pour obtenir les nouveaux codes. Les connecteurs restent relies.")
        }
        if ((sub === "utilise" || sub === "use") && name) {
          return useHost(name) ? done(200, `${name} est maintenant le PC que je pilote par defaut.`) : done(404, `Aucun PC relie ne s'appelle ${name}.`)
        }
        if ((sub === "retire" || sub === "oublie" || sub === "supprime") && name) {
          const same = (a: string) => a.toLowerCase() === name.toLowerCase()
          const known = cfg().devices.find((d) => same(d.name))
          const wasHost = removeHost(name)
          if (wasHost || known?.role === "connector") {
            patchConfig({ devices: cfg().devices.filter((d) => !(same(d.name) && d.role === "connector")) })
            return done(200, `${name} est retire : je ne le pilote plus. Sur ce PC, le connecteur peut etre quitte ou desinstalle.`)
          }
          if (known?.role === "client") {
            return done(200, `${name} est un poste client : tous les clients partagent la meme cle, je ne peux donc pas en retirer un seul. Pour couper son acces, il faut renouveler la cle (appareils nouvelle-cle), ce qui revoque tous les clients et tous les liens de navigateur.`)
          }
          return done(404, `Aucun poste relie ne s'appelle ${name}.`)
        }

        const devices = cfg().devices
        const hosts = getHosts()
        const rows = [
          ...devices.map((d) => [d.name, d.role === "connector" ? "Connecteur" : "Poste client", d.address, new Date(d.pairedAt).toLocaleDateString("fr-FR")]),
          // PC distants declares a la main (SSH), hors appairage.
          ...hosts.filter((h) => !devices.some((d) => d.role === "connector" && d.name.toLowerCase() === h.alias.toLowerCase())).map((h) => [h.alias, h.method === "agent" ? "Connecteur" : "PC distant (SSH)", h.host, "-"])
        ]
        if (!rows.length) return done(200, "Aucun poste relie pour l'instant. Pour en relier un : appairage.")
        this.emit({
          type: "panel_show",
          panel: {
            title: "POSTES RELIÉS",
            subtitle: hosts[0] ? `PC piloté par défaut : ${hosts[0].alias}` : undefined,
            blocks: [
              { type: "table", head: ["NOM", "RÔLE", "ADRESSE", "RELIÉ LE"], rows },
              { type: "text", text: "Retirer un connecteur : « retire le poste … ». Couper tous les postes clients et tous les liens de navigateur : « renouvelle la clé d'accès ».", dim: true }
            ]
          }
        })
        return done(200, `${rows.length} poste${rows.length > 1 ? "s" : ""} relie${rows.length > 1 ? "s" : ""} : ${rows.map((r) => `${r[0]} (${r[1]})`).join(", ")}. Liste affichee a l'ecran.`)
      }

      // Mise a jour de JARVIS : ou elle en est, la verifier, l'installer tout de suite.
      case "maj":
      case "update": {
        if (process.platform !== "win32") return done(400, "Sur le serveur, JARVIS se met a jour par son paquet.")
        const { checkNow, installUpdate, updateStatus } = await import("./updater")
        const sub = (args[0] ?? "").toLowerCase()
        if (sub === "installe" || sub === "installer" || sub === "install") {
          return installUpdate()
            ? done(200, "Installation de la mise a jour : JARVIS se ferme et revient dans un instant.")
            : done(200, "Aucune mise a jour prete a installer. " + updateStatus())
        }
        if (sub === "verifie" || sub === "vérifie" || sub === "check") checkNow()
        return done(200, updateStatus())
      }

      // Appairage d'un autre poste (ecran supplementaire, ou PC a piloter) : un code a huit chiffres.
      case "appairage":
      case "appaire":
      case "pair": {
        const { lanAddress, openLanAccess } = await import("./mobile")
        const { startPairing } = await import("./pairing")
        if (!(await openLanAccess())) return done(500, "Impossible d'ouvrir l'ecoute sur le reseau : le port 8779 est peut-etre pris, ou le pare-feu de Windows a refuse.")
        // Sans regle de pare-feu, Windows bloquerait en silence les autres postes : on la demande ici.
        const { ensureFirewall, MAIN_ACCESS } = await import("./firewall")
        const reachable = await ensureFirewall(MAIN_ACCESS)
        const { identity } = await import("./tls")
        const { code, minutes } = startPairing((await identity()).fingerprint)
        const spaced = code.slice(0, 4) + " " + code.slice(4)
        const address = lanAddress()
        this.emit({
          type: "panel_show",
          panel: {
            title: "APPAIRAGE",
            subtitle: `Code valable ${minutes} minutes`,
            blocks: [
              { type: "text", text: spaced },
              { type: "text", text: "Sur l'autre PC : lancez JARVIS, choisissez « Rejoindre un JARVIS existant » ou « Connecteur », puis tapez ce code.", dim: true },
              ...(address ? [{ type: "text" as const, text: `S'il ne me trouve pas tout seul, mon adresse est ${address}.`, dim: true }] : []),
              ...(reachable
                ? []
                : [{ type: "quote" as const, text: "Windows n'a pas autorisé JARVIS sur le réseau : les autres PC ne pourront pas me joindre. Redemandez un appairage et acceptez la demande de Windows." }])
            ]
          }
        })
        return done(200, `Code d'appairage : ${spaced}, valable ${minutes} minutes, affiche a l'ecran. Sur l'autre PC, monsieur lance JARVIS et choisit de rejoindre un JARVIS existant.${address ? " Adresse de ce poste : " + address + "." : ""}${reachable ? "" : " ATTENTION : Windows n'a pas autorise JARVIS dans le pare-feu, les autres PC ne pourront pas le joindre ; il faut redemander l'appairage et accepter la demande de Windows."}`)
      }

      // Abonnement Claude : le relier au cerveau (facultatif, JARVIS repond sans lui).
      case "claude": {
        if (process.platform !== "win32") return done(400, "Sur le serveur, l'abonnement se relie par : claude auth login.")
        const { claudeReady, connectClaude, downloadedExe } = await import("./brain")
        const exe = await downloadedExe()
        if (!exe) return done(500, "Le cerveau n'est pas encore installe : relancez JARVIS avec une connexion internet.")
        const sub = (args[0] ?? "").toLowerCase()
        if (sub === "etat" || sub === "état" || sub === "status") {
          return done(200, (await claudeReady(exe)) ? "Abonnement Claude relie." : "Abonnement Claude non relie : modeles gratuits en service.")
        }
        if (await claudeReady(exe)) return done(200, "L'abonnement Claude est deja relie.")
        await connectClaude(exe)
        return done(200, "Fenetre de connexion ouverte a l'ecran : monsieur se connecte dans son navigateur, puis Claude sera en service.")
      }

      // Controle a distance via Tailscale.
      case "remote":
      case "fix": {
        const { remoteExec, remoteInfo, remoteLaunch, testConnection, getHosts, wakeHost, sleepHost } = await import("./remote")
        const sub = (args[0] ?? "").toLowerCase()

        // Sur le serveur, FIX est joint directement (sa propre cle SSH, secours par la tablette dans remote.ts).
        // Seule l'installation de l'agent, qui copie des fichiers Windows, passe par la tablette.
        if (process.platform !== "win32" && sub === "agent") {
          const { pcCommand } = await import("./mobile")
          const r = await pcCommand("remote", args, 90_000)
          done(r.ok ? 200 : 502, r.ok ? r.text : `FIX passe par la tablette, injoignable : ${r.text}`)
          return
        }

        if (sub === "wake" || sub === "allume") {
          done(200, await wakeHost())
          return
        }
        if (sub === "sleep" || sub === "veille") {
          const result = await sleepHost()
          done(result.code === 0 ? 200 : 500, result.code === 0 ? "PC fixe mis en veille." : result.output)
          return
        }
        if (sub === "screen" || sub === "ecran") {
          this.emit({ type: "app_open", app: "fixscreen" })
          done(200, "Ecran du PC fixe projete dans l'interface.")
          return
        }
        if (sub === "agent") {
          const { deployAgent } = await import("./remote")
          const { actionUrl } = await import("./mobile")
          const { notifyTopic } = await import("./notify")
          done(200, await deployAgent(actionUrl("sentinel-off"), await notifyTopic()))
          return
        }
        if (sub === "status" && args[1] === "agent") {
          const { remoteStatus } = await import("./remote")
          const status = await remoteStatus()
          done(status ? 200 : 503, status ? JSON.stringify(status) : "agent injoignable")
          return
        }

        if (sub === "launch" || sub === "lance" || sub === "ouvre") {
          const target = args.slice(1).join(" ").trim()
          if (!target) {
            done(400, "Quoi ouvrir ? Ex. : remote launch \"Opera GX\"")
            return
          }
          const { agentLaunch } = await import("./remote")
          const viaAgent = await agentLaunch(target)
          if (viaAgent) {
            done(/^Echec/.test(viaAgent) ? 500 : 200, `[${getHosts()[0]?.alias ?? "PC distant"}] ${viaAgent}`)
            return
          }
          const result = await remoteLaunch(target)
          done(result.code === 0 ? 200 : 500, `[${result.host}] ${result.output}`)
          return
        }

        // Script dans un fichier : aucun souci de guillemets ni de $.
        if (sub === "--file") {
          const script = await readPanelFile(args[1])
          if (!script) {
            done(400, "Fichier de script vide ou introuvable.")
            return
          }
          const result = await remoteExec(script)
          done(result.code === 0 ? 200 : 500, `[${result.host}] ${result.output}`)
          return
        }

        if (sub === "test" || sub === "ping") {
          const host = getHosts()[0]
          if (!host) { done(500, "Aucun PC distant configure."); return }
          const result = await testConnection(host)
          done(result.ok ? 200 : 500, result.detail)
          return
        }

        if (sub === "info" || sub === "status") {
          done(200, await remoteInfo())
          return
        }

        // Tout le reste = commande PowerShell a executer sur le PC distant.
        const cmd = args.join(" ").trim()
        if (!cmd) {
          done(200, await remoteInfo())
          return
        }
        const result = await remoteExec(cmd)
        done(result.code === 0 ? 200 : 500, `[${result.host}] ${result.output}`)
        return
      }

      default:
        done(400, `commande inconnue : ${command || "aucune"}`)
    }
  }
}
