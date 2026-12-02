import { app, BrowserWindow, Menu, desktopCapturer, dialog, globalShortcut, ipcMain, powerMonitor, powerSaveBlocker, screen, shell } from "electron"
import { execFile } from "node:child_process"
import { appendFile, copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { cpus, freemem, homedir, totalmem } from "node:os"
import { join, resolve } from "node:path"
import type { JarvisEvent, JarvisStatus } from "../shared/types"
import { JarvisSession } from "./session"
import { CoreLink, coreConfig } from "./core-link"
import { synthesize, voiceState, setVoiceSettings } from "./tts"
import { Alarms } from "./alarms"
import { projectRoot, rebuild } from "./rebuild"
import { UiBridge, UI_MCP } from "./ui"
import { tuneNetwork } from "./network"
import { setNotesSource } from "./notes"
import { VoiceInput } from "./voice"
import { VoiceRouter } from "./router"
import { transcribe, whisperAvailable } from "./whisper"
import { MobileServer } from "./mobile"
import { Proactive } from "./proactive"
import { Sentinel } from "./sentinel"
import { notify, setNotifyForward } from "./notify"
import { startTodoReminders, stopTodoReminders } from "./todo"
import { remoteScreenshot } from "./remote"
import { faceModel, loadFaces, saveFaces } from "./face"
import { letterPrompt, saveLetter } from "./letters"
import { FORGE_DIR, forgeFile, forgePrompt, setForgeEmitter } from "./forge"
import { UI_CLI } from "./ui"
import { initPointer, restorePointer } from "./pointer"
import { askAboutZone, initZone, withCircledZone } from "./zone"
import { claudePending, clearClaudePending, needsSetup, runSetup } from "./setup"
import { claudeReady, connectClaude, ensureBrain } from "./brain"
import { earsReady, ensureEars } from "./prereq"
import { runConnector } from "./connector"
import { startUpdater } from "./updater"
import { cfg } from "../core/config"

let whisperQueue: Promise<void> = Promise.resolve()
let whisperPending = 0

// Autorise la lecture audio sans interaction préalable (réponses vocales).
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")

// Cet écran est réglé à 150 % : Chromium peignait donc l'interface en
// 2880 x 1920, soit 2,25 fois plus de pixels que nécessaire. On rend en 1:1 et
// on compense par le zoom (voir createWindow) : même aspect, GPU soulagé.
app.commandLine.appendSwitch("force-device-scale-factor", "1")

if (process.env.JARVIS_DEBUG === "1") {
  app.commandLine.appendSwitch("remote-debugging-port", "9229")
}

// Une seule instance : une seconde tentative ramène la fenêtre existante.
const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) app.quit()

app.setAppUserModelId("com.jarvis.assistant")

let win: BrowserWindow | null = null
let session: JarvisSession | null = null
/** Ce PC est un client du coeur de JARVIS (serveur) : cerveau, alarmes et listes vivent la-bas. */
let coreMode = false
let router: VoiceRouter | null = null
let voice: VoiceInput | null = null
let uiBridge: UiBridge | null = null
let alarms: Alarms | null = null
let mobile: MobileServer | null = null
let proactive: Proactive | null = null
let sentinel: Sentinel | null = null
let voiceEnabled = true
let micError: string | null = null
let currentModel = "-"
let lastStatus: JarvisStatus = "boot"
let lastVoice: "ready" | "off" | "error" = "off"

/** Regle absolue de monsieur : aucun tiret cadratin, ni a l'ecran ni a voix haute. */
const noEmDash = (text: string) => text.replace(/\s*\u2014\s*/g, ", ")

function emit(raw: JarvisEvent) {
  let event = raw
  if (event.type === "assistant_delta") event = { ...event, delta: noEmDash(event.delta) }
  else if (event.type === "assistant_end") event = { ...event, text: noEmDash(event.text) }
  else if (event.type === "notice") event = { ...event, message: noEmDash(event.message) }
  else if (event.type === "ack") event = { ...event, text: noEmDash(event.text) }
  else if (event.type === "panel_show") event = { ...event, panel: JSON.parse(JSON.stringify(event.panel).replace(/\s*\u2014\s*/g, " - ")) }
  if (event.type === "state") {
    lastStatus = event.status
    router?.setBusy(event.status === "thinking")
  }
  if (event.type === "model") {
    currentModel = event.name
  }
  if (event.type === "voice") lastVoice = event.state
  if ((event.type === "wake" && event.active) || (event.type === "heard" && event.accepted)) summon()
  // « Jarvis » entendu par le micro du PC : le cerveau se tient pret pendant que monsieur parle.
  if (event.type === "wake" && event.active) session?.touch()
  // Pendant un redemarrage, une minuterie peut encore emettre alors que la
  // fenetre est deja detruite : ecrire dedans leverait une exception fatale.
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("jarvis:event", event)
  mobile?.broadcast(event)
  // En client, c'est le coeur qui envoie la notification de l'alarme : pas de doublon.
  if (event.type === "alarm_alert" && !coreMode) {
    void notify(event.label, { title: "Alarme JARVIS", priority: 5, tags: ["alarm_clock"] })
  }
}

/** Comme Siri : « Jarvis » ramène la fenêtre au premier plan, même cachée ou réduite. */
function summon() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  if (win.isFocused()) return
  // Windows bloque le vol de focus : passage bref en « toujours au-dessus ».
  win.setAlwaysOnTop(true, "screen-saver")
  win.show()
  win.focus()
  win.moveTop()
  setTimeout(() => win?.setAlwaysOnTop(false), 400)
}

/** Réaffiche les derniers échanges (chat.log) après un redémarrage, sans les prononcer. */
async function replayHistory() {
  try {
    const raw = await readFile(join(app.getPath("userData"), "chat.log"), "utf8")
    const items: { role: "user" | "assistant"; text: string; at: number }[] = []
    for (const line of raw.split(/\r?\n/).slice(-60)) {
      const m = /^(\S+)\s{2}\[(texte|voix|telephone|agent|raccourci)\]\s{2}(.*)$/.exec(line)
      if (!m) continue
      const at = Date.parse(m[1])
      if (!Number.isFinite(at) || Date.now() - at > 12 * 3600_000 || !m[3].trim()) continue
      items.push({ role: m[2] === "texte" || m[2] === "voix" || m[2] === "telephone" ? "user" : "assistant", text: m[3], at })
    }
    if (items.length) win?.webContents.send("jarvis:event", { type: "history", items: items.slice(-14) })
  } catch {
    /* pas encore d'historique */
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    frame: false,
    // JARVIS occupe tout l'écran dès l'ouverture (F11 ou Échap pour en sortir).
    fullscreen: true,
    backgroundColor: "#03070c",
    titleBarStyle: "hidden",
    icon: join(app.getAppPath(), "build", "icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.once("ready-to-show", () => win?.show())

  // Compense le rendu 1:1 forcé plus haut : l'interface garde exactement la
  // même taille apparente, avec 2,25 fois moins de pixels à peindre.
  try {
    const scale = screen.getPrimaryDisplay().scaleFactor
    if (scale > 1) win.webContents.setZoomFactor(scale)
  } catch {
    /* réglage indisponible */
  }

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return
    if (input.key === "F11") {
      win?.setFullScreen(!win.isFullScreen())
      event.preventDefault()
    } else if (input.key === "Escape" && win?.isFullScreen()) {
      win?.setFullScreen(false)
      event.preventDefault()
    }
  })

  // Rejoue l'état connu une fois la page chargée : les événements émis pendant
  // le chargement (modèle, voix, statut) seraient sinon perdus.
  win.webContents.on("did-finish-load", () => {
    win?.webContents.send("jarvis:event", { type: "state", status: lastStatus })
    win?.webContents.send("jarvis:event", {
      type: "voice",
      state: voiceEnabled ? lastVoice : "off"
    })
    if (currentModel !== "-") {
      win?.webContents.send("jarvis:event", { type: "model", name: currentModel })
    }
    if (sentinel?.state().local) win?.webContents.send("jarvis:event", { type: "sentinel", active: true })
    void replayHistory()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: "deny" }
  })

  if (process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(process.env["ELECTRON_RENDERER_URL"])
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"))
  }
}

function startMetrics() {
  let previous = cpus().reduce(
    (acc, cpu) => {
      for (const value of Object.values(cpu.times)) acc.total += value
      acc.idle += cpu.times.idle
      return acc
    },
    { total: 0, idle: 0 }
  )

  setInterval(() => {
    const current = cpus().reduce(
      (acc, cpu) => {
        for (const value of Object.values(cpu.times)) acc.total += value
        acc.idle += cpu.times.idle
        return acc
      },
      { total: 0, idle: 0 }
    )

    const totalDelta = current.total - previous.total
    const idleDelta = current.idle - previous.idle
    const cpu = totalDelta > 0 ? Math.max(0, Math.min(1, 1 - idleDelta / totalDelta)) : 0
    previous = current

    const mem = 1 - freemem() / totalmem()
    session?.setCpuLoad(cpu)
    proactive?.metrics(cpu, mem)
    emit({ type: "metrics", cpu, mem })
  }, 2000)
}

// Liaisons sortantes adaptees a une connexion lente (voir network.ts), avant tout appel reseau.
tuneNetwork()

app.whenReady().then(async () => {
  // JARVIS doit rester actif en permanence : on interdit la veille du systeme
  // et l'extinction de l'ecran (donc le verrouillage qui en decoule) tant qu'il tourne.
  try {
    powerSaveBlocker.start("prevent-display-sleep")
    powerSaveBlocker.start("prevent-app-suspension")
  } catch {
    /* blocage indisponible */
  }
  if (!singleInstance) return

  Menu.setApplicationMenu(null)

  // Premiere mise en route : tant qu'aucune config n'existe, on affiche
  // l'assistant d'installation, qui ecrit la config puis relance l'application.
  if (needsSetup()) {
    const preloadPath = join(__dirname, "../preload/index.js")
    await runSetup(preloadPath, (w) => {
      if (process.env["ELECTRON_RENDERER_URL"]) {
        void w.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/setup.html`)
      } else {
        void w.loadFile(join(__dirname, "../renderer/setup.html"))
      }
    })
    return
  }

  // Role « connecteur » : pas de fenetre, ce PC se laisse piloter par un JARVIS principal.
  if (cfg().role === "connector") {
    try {
      await runConnector()
      return
    } catch (error) {
      console.error("[jarvis] connecteur :", error)
    }
  }

  createWindow()

  // Client du serveur (core.json present) : le cerveau est celui du coeur ; sinon, cerveau local comme avant.
  const core = await coreConfig()
  coreMode = Boolean(core)
  session = core ? (new CoreLink(core) as unknown as JarvisSession) : new JarvisSession(join(app.getPath("userData"), "jarvis-session.json"))
  session.attach(emit)
  if (core) console.log("[jarvis] client du coeur :", core.url)
  // Le telephone est relie au coeur : les notifications de ce PC (sentinelle, PC fixe) passent par lui.
  if (core) setNotifyForward((message, options) => (session as unknown as CoreLink).forwardNotify(message, options))

  // Guidage visuel : le parcours est sur disque, il survit aux redémarrages.
  initPointer(join(app.getPath("userData"), "jarvis-pointer.json"), (text) => {
    const id = `pointer_${Date.now()}`
    emit({ type: "assistant_start", id })
    emit({ type: "assistant_end", id, text })
  })
  setTimeout(() => void restorePointer(), 9000)

  alarms = new Alarms(join(app.getPath("userData"), "jarvis-alarms.json"), emit)
  // En client, les alarmes et les rappels sont tenus par le coeur : les charger ici les ferait sonner deux fois.
  if (!coreMode) await alarms.load()
  session.setAlarms(alarms)
  // Liste de choses a faire : rappel du matin et taches a heure dite, en notification sur le telephone.
  if (!coreMode) startTodoReminders((reminder) => void notify(reminder.message, { title: reminder.title, tags: ["memo"] }))

  router = new VoiceRouter(
    (text) => {
      // Un cercle tracé au curseur pendant qu'il parle est joint à la demande.
      void withCircledZone(text).then((full) => session?.send(full, true))
    },
    emit,
    // « Jarvis » pendant qu'il parle : coupe la voix côté interface.
    () => emit({ type: "halt" })
  )

  const voiceLog = join(app.getPath("userData"), "voice.log")
  voice = new VoiceInput(
    (heard) => {
      const stamp = () => new Date().toLocaleTimeString("fr-FR")
      void appendFile(
        voiceLog,
        `${stamp()} [${heard.grammar ?? "?"}] ${heard.confidence.toFixed(2)} ${heard.duration ?? 0}s ${heard.text}\n`
      ).catch(() => {})
      if (!router) return

      // « Jarvis » net : activation immédiate, sans attendre Whisper.
      if (router.isSureWake(heard) || !heard.wav || !whisperAvailable()) return router.handle(heard)
      if (!router.wants(heard)) return
      // Bruit de fond continu (télé, discussion) : on ne laisse pas la file grossir.
      if (whisperPending >= 2 && !heard.grammar?.startsWith("wake")) return

      // Sinon Whisper retranscrit la phrase (la dictée Windows est trop approximative).
      whisperPending++
      void (whisperQueue = whisperQueue.then(async () => {
        const text = await transcribe(heard.wav!, heard.duration).finally(() => whisperPending--)
        void appendFile(voiceLog, `${stamp()} [whisper] ${text}\n`).catch(() => {})
        if (text) router?.handle({ ...heard, text, grammar: "whisper", confidence: 1 })
        else if (heard.grammar === "wake") router?.handle(heard)
      }))
    },
    (state, detail) => {
      if (state === "ready") {
        micError = null
        emit({ type: "voice", state: voiceEnabled ? "ready" : "off" })
      } else if (state === "off") {
        emit({ type: "voice", state: "off" })
      } else {
        micError = detail ?? "Micro indisponible"
        emit({ type: "voice", state: "error", detail: micError })
        emit({ type: "notice", level: "error", message: micError })
      }
    }
  )

  ipcMain.handle("jarvis:send", async (_event, text: string) => {
    await session?.send(String(text ?? ""))
  })

  ipcMain.handle("jarvis:interrupt", async () => {
    await session?.interrupt()
  })

  ipcMain.handle("jarvis:hide", async () => {
    win?.hide()
  })

  ipcMain.handle("jarvis:tts", async (_event, text: string) => synthesize(String(text ?? "")))

  ipcMain.handle("jarvis:voice:get", async () => voiceState())

  ipcMain.handle("jarvis:voice:set", async (_event, patch: unknown) =>
    setVoiceSettings(patch && typeof patch === "object" ? (patch as any) : {})
  )

  ipcMain.handle("jarvis:openExternal", async (_event, url: string) => {
    const target = String(url ?? "")
    if (!/^https:\/\//i.test(target)) return
    await shell.openExternal(target)
  })

  ipcMain.handle("jarvis:ptt", async (_event, down: boolean) => {
    router?.setPushToTalk(Boolean(down))
  })

  ipcMain.handle("jarvis:voice", async (_event, enabled: boolean) => {
    voiceEnabled = Boolean(enabled)
    router?.setEnabled(voiceEnabled)
    if (!voiceEnabled) {
      emit({ type: "voice", state: "off" })
      return
    }
    if (!voice?.running) voice?.start()
    emit({ type: "voice", state: micError ? "error" : "ready", detail: micError ?? undefined })
  })

  // Commande vocale enregistrée par l'interface après « Jarvis » → Whisper → agent.
  ipcMain.handle("jarvis:command", async (_event, data: ArrayBuffer | null) => {
    if (!data || !router) {
      void appendFile(voiceLog, `${new Date().toLocaleTimeString("fr-FR")} [commande] aucune parole captée\n`).catch(() => {})
      // Pas de parole captée : on laisse la fenêtre d'écoute ouverte, le secours
      // (dictée Windows + Whisper) peut encore fournir la commande.
      return ""
    }
    const wav = join(app.getPath("temp"), `jarvis-cmd-${Date.now() % 4}.wav`)
    await writeFile(wav, Buffer.from(data))
    const seconds = Math.max(0, (data.byteLength - 44) / 32000)
    // Modèle rapide (~1 s) plutôt que précis (~3,5 s) : Claude rattrape les
    // approximations phonétiques, la réactivité compte davantage ici.
    const raw = await transcribe(wav, seconds, "fast")
    // La pré-écoute contient souvent « Jarvis » : on le retire.
    const text = raw.replace(/^.*?\b(?:jarvis+e?|djarvis|jarvi)\b[\s,.;:!?]*/i, "").trim() || raw
    const clean = /^(?:jarvis+e?|djarvis|jarvi)[\s,.;:!?]*$/i.test(text) ? "" : text
    void appendFile(join(app.getPath("userData"), "voice.log"), `${new Date().toLocaleTimeString("fr-FR")} [commande ${seconds.toFixed(1)}s] ${raw}\n`).catch(() => {})
    router.external(clean)
    return clean
  })

  // Liste des fenêtres Windows capturables (flux vidéo, pas une recopie).
  ipcMain.handle("jarvis:windows", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 300, height: 190 },
      fetchWindowIcons: true
    })
    return sources
      .filter((s) => s.name && s.name !== "J.A.R.V.I.S.")
      .map((s) => ({
        id: s.id,
        name: s.name,
        thumbnail: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null
      }))
  })

  // L'interface relève la batterie via Chromium : instantané, là où
  // Get-CimInstance Win32_Battery coûterait quatre secondes.
  ipcMain.handle("jarvis:battery", async (_event, level: number, charging: boolean) => {
    session?.setBattery(
      typeof level === "number" && level >= 0 ? { level, charging: Boolean(charging) } : null
    )
    if (typeof level === "number") proactive?.battery(level, Boolean(charging))
  })

  /**
   * Sonnerie d'alarme personnelle : si monsieur dépose un fichier audio dans
   * %LOCALAPPDATA%\Jarvis\ (alarm.mp3, alarm.wav, alarm.m4a, alarm.ogg), il
   * remplace la fanfare de synthèse. Ses fichiers, sa musique.
   */
  ipcMain.handle("jarvis:alarmSound", async () => {
    const dir = join(process.env.LOCALAPPDATA ?? app.getPath("userData"), "Jarvis")
    for (const name of ["alarm.mp3", "alarm.wav", "alarm.m4a", "alarm.ogg", "alarm.flac"]) {
      const path = join(dir, name)
      try {
        const data = await readFile(path)
        if (data.length > 1024) return data.toString("base64")
      } catch {
        /* fichier suivant */
      }
    }
    return null
  })

  ipcMain.handle("jarvis:speaking", async (_event, value: boolean) => {
    router?.setSpeaking(Boolean(value))
  })

  ipcMain.handle("jarvis:snapshot", async () => ({
    model: currentModel,
    voice: voiceEnabled ? lastVoice : "off",
    status: lastStatus
  }))

  // ------------------------------------------------- applications holographiques

  ipcMain.handle("jarvis:text:save", async (_event, name: string, content: string) => {
    const options = {
      defaultPath: join(app.getPath("documents"), String(name || "note-jarvis.txt")),
      filters: [
        { name: "Texte", extensions: ["txt", "md", "json", "csv", "log"] },
        { name: "Tous les fichiers", extensions: ["*"] }
      ]
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, String(content ?? ""), "utf8")
    return result.filePath
  })

  ipcMain.handle("jarvis:text:open", async () => {
    const options = {
      properties: ["openFile" as const],
      filters: [
        { name: "Texte", extensions: ["txt", "md", "json", "csv", "log", "js", "ts", "css", "html"] },
        { name: "Tous les fichiers", extensions: ["*"] }
      ]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    const target = result.filePaths[0]
    const content = await readFile(target, "utf8")
    return { path: target, content }
  })

  ipcMain.handle("jarvis:text:read", async (_event, path: string) => {
    try {
      const target = resolve(String(path ?? ""))
      const info = await stat(target)
      if (!info.isFile() || info.size > 4 * 1024 * 1024) return null
      return { path: target, content: await readFile(target, "utf8") }
    } catch {
      return null
    }
  })

  ipcMain.handle("jarvis:fs:list", async (_event, path?: string) => {
    const target = resolve(String(path || homedir()))
    const dirents = await readdir(target, { withFileTypes: true })
    const entries = await Promise.all(
      dirents.slice(0, 600).map(async (dirent) => {
        const full = join(target, dirent.name)
        let size = 0
        let mtime = 0
        try {
          const info = await stat(full)
          size = info.size
          mtime = info.mtimeMs
        } catch {
          /* entrée inaccessible */
        }
        return { name: dirent.name, path: full, dir: dirent.isDirectory(), size, mtime }
      })
    )
    entries.sort((a, b) =>
      a.dir === b.dir ? a.name.localeCompare(b.name, "fr") : a.dir ? -1 : 1
    )
    return { path: target, entries }
  })

  ipcMain.handle("jarvis:shell:run", async (_event, raw: string) => {
    const command = String(raw ?? "").trim()
    if (!command) return { output: "", code: 0 }
    return await new Promise<{ output: string; code: number }>((done) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", command],
        { windowsHide: true, timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const code =
            error && typeof (error as any).code === "number"
              ? (error as any).code
              : error
                ? 1
                : 0
          const output = [stdout, stderr]
            .filter((part) => part && part.trim())
            .join("\n")
            .trim()
          done({
            output: output || (error ? (error as Error).message : ""),
            code
          })
        }
      )
    })
  })

  ipcMain.handle("jarvis:shell:open", async (_event, path: string) => {
    await shell.openPath(String(path ?? ""))
  })

  ipcMain.handle("jarvis:fix:shot", async () => {
    const jpeg = await remoteScreenshot().catch(() => null)
    return jpeg ? jpeg.toString("base64") : null
  })

  ipcMain.handle("jarvis:sentinel:shot", async (_event, data: ArrayBuffer, note?: string) => {
    if (data && data.byteLength > 1000 && data.byteLength < 8 * 1024 * 1024) {
      await sentinel?.localShot(Buffer.from(data), typeof note === "string" ? note.slice(0, 120) : undefined)
    }
  })

  ipcMain.handle("jarvis:face:model", async (_event, name: string) => faceModel(projectRoot(app.getAppPath()) ?? app.getAppPath(), String(name)))
  ipcMain.handle("jarvis:face:load", async () => loadFaces())
  ipcMain.handle("jarvis:face:save", async (_event, descriptors: number[][]) => saveFaces(Array.isArray(descriptors) ? descriptors.slice(0, 20) : []))
  ipcMain.handle("jarvis:face:welcome", async () => {
    await sentinel?.ownerBack()
  })

  // Notes de mise a jour : lues dans le depot, donc a jour sans recompiler.
  {
    const root = projectRoot(app.getAppPath())
    setNotesSource(root ? join(root, "android", "notes.json") : null)
  }

  uiBridge = new UiBridge(
    emit,
    async () => {
      const root = projectRoot(app.getAppPath())
      if (!root) return { ok: false as const, stage: "typecheck" as const, output: "Projet source introuvable." }
      return rebuild(root)
    },
    () => {
      app.relaunch()
      app.exit(0)
    },
    alarms ?? undefined
  )
  try {
    await uiBridge.start()
    // Le cerveau lance les commandes de JARVIS en appel direct (serveur MCP) : on verifie qu'il le connait.
    void import("./server").then(({ ensureMcp }) => ensureMcp(UI_MCP)).then((state) => {
      if (state === "ajoute") emit({ type: "notice", level: "info", message: "Outils rapides de JARVIS déclarés auprès du cerveau." })
    })
  } catch (error) {
    console.error("[jarvis] passerelle interface:", error)
  }

  globalShortcut.register("Alt+Space", () => {
    void session?.interrupt()
    emit({ type: "halt" })
    emit({ type: "notice", level: "info", message: "Arrêt d'urgence" })
  })

  // Demander sur une zone : Ctrl+Maj+A, puis on encadre la zone à la souris.
  initZone((text) => void session?.send(text))
  globalShortcut.register("CommandOrControl+Shift+A", () => void askAboutZone())

  globalShortcut.register("CommandOrControl+Shift+J", () => {
    if (!win) return
    if (win.isVisible()) win.hide()
    else {
      win.show()
      win.focus()
    }
  })

  mobile = new MobileServer(
    async (text, voice, phone) => {
      if (phone) await session?.sendFromPhone(text)
      else await session?.send(text, voice === true)
    },
    () => {
      void session?.interrupt()
      emit({ type: "halt" })
    },
    synthesize,
    () => remoteScreenshot().catch(() => null)
  )
  try {
    await mobile.start()
  } catch (error) {
    console.error("[jarvis] acces mobile:", error)
    mobile = null
  }

  sentinel = new Sentinel(emit)
  // Sentinelle retrouvee armee apres un redemarrage : l'interface reprend la surveillance.
  if (sentinel.state().local) emit({ type: "sentinel", active: true })
  session.setSentinel(sentinel)
  uiBridge?.setSentinel(sentinel)

  proactive = new Proactive(emit, () => lastStatus === "thinking", () => powerMonitor.getSystemIdleTime())
  if (alarms) proactive.setAlarms(alarms)
  session.setSnooze((minutes) => proactive?.snooze(minutes) ?? "sourdine indisponible")
  void proactive.start()

  // Atelier : creations sur le PC fixe, suivies a l'ecran et sur l'iPhone.
  setForgeEmitter(emit)
  const forgeFromPhoto = async (image: Buffer | null, text: string, fromPhone?: boolean) => {
    const clean = text.trim().slice(0, 500)
    if (!image) {
      if (clean) await session?.send(clean)
      return "ok"
    }
    await mkdir(FORGE_DIR, { recursive: true })
    const path = join(FORGE_DIR, `photo-${Date.now()}.${image[0] === 0xff ? "jpg" : "png"}`)
    await writeFile(path, image)
    await session?.delegate(clean || "Photo envoyee a l'atelier", forgePrompt(path, clean, UI_CLI), fromPhone ? "phone" : undefined)
    return "ok"
  }
  mobile?.setForgeHandler(forgeFromPhoto)

  // Contexte du Galaxy Z Fold : voiture (Bluetooth) et arrivee a la maison
  // (Wi-Fi). Aucune parole spontanee : seulement des gestes silencieux.
  // Scenario joue par le telephone seul : il apparait dans le journal, sans rien relancer.
  mobile?.setScenarioHandler((name) => emit({ type: "notice", level: "info", message: `Scénario « ${name} » joué sur le téléphone.` }))
  mobile?.setLocalHandler((said) => emit({ type: "notice", level: "info", message: `Fait sur le téléphone : « ${said} ».` }))
  mobile?.setWarmHandler(() => session?.touch())
  mobile?.setContextHandler(async (event, detail) => {
    session?.setPhoneContext(event, detail)
    if (event === "home_arrive") {
      const armed = sentinel?.state()
      if (armed && (armed.local || armed.fix)) {
        const message = await sentinel!.disarm()
        emit({ type: "notice", level: "info", message: `Retour a la maison detecte : ${message}` })
      }
      // Routine d'arrivee creee par monsieur (« arrivee maison »), jouee sans bavardage.
      const { findRoutine } = await import("./routines")
      const routine = findRoutine("arrivee maison") ?? findRoutine("retour maison")
      if (routine) void session?.runRoutine(routine)
    }
  })
  ipcMain.handle("jarvis:forge:create", async (_event, data: ArrayBuffer | null, text: string) => {
    const image = data && data.byteLength > 1000 && data.byteLength < 30 * 1024 * 1024 ? Buffer.from(data) : null
    return forgeFromPhoto(image, String(text ?? ""))
  })
  ipcMain.handle("jarvis:forge:file", async (_event, id: string, source?: boolean) => {
    const file = await forgeFile(String(id), Boolean(source))
    if (!file) return null
    const data = await readFile(file.path).catch(() => null)
    return data ? { mime: file.mime, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) } : null
  })
  ipcMain.handle("jarvis:forge:save", async (_event, id: string) => {
    const file = await forgeFile(String(id))
    if (!file || !win) return null
    const ext = file.path.split(".").pop()!
    const choice = await dialog.showSaveDialog(win, {
      defaultPath: join(app.getPath("downloads"), `jarvis-${id}.${ext}`),
      filters: [{ name: ext === "mp4" ? "Video" : "Image", extensions: [ext] }]
    })
    if (choice.canceled || !choice.filePath) return null
    await copyFile(file.path, choice.filePath)
    return choice.filePath
  })
  ipcMain.handle("jarvis:forge:reveal", async (_event, id: string) => {
    const file = await forgeFile(String(id))
    if (file) shell.showItemInFolder(file.path)
  })

  // Courrier photographie depuis l'iPhone : enregistre ici, lu par le modele.
  mobile?.setLetterHandler(async (jpeg, fromPhone) => {
    const path = await saveLetter(jpeg)
    await session?.delegate("Lis ce courrier photographie", letterPrompt(path, UI_CLI), fromPhone ? "phone" : undefined)
  })

  // Boutons des notifications iPhone.
  mobile?.setActionHandler(async (action) => {
    if (action === "sentinel-off") return (await sentinel?.disarm()) ?? "Sentinelle indisponible."
    if (action === "deter") return sentinel?.deter() ?? "Indisponible."
    if (action === "snooze") return proactive?.snooze(60) ?? "Indisponible."
    return "Action inconnue."
  })

  startMetrics()
  // Mises a jour automatiques (voir updater.ts).
  startUpdater((message) => emit({ type: "notice", level: "info", message }))

  // Cerveau local (hors mode client) : telechargement au besoin, cle BYOK,
  // serveur de fond. Non bloquant : en cas d'echec, session.start le signalera.
  if (!coreMode) {
    const brainExe = await ensureBrain((message) => emit({ type: "notice", level: "info", message })).catch((error) => {
      console.error("[jarvis] cerveau:", error)
      return null
    })
    // Demande faite dans l'assistant d'installation : relier l'abonnement Claude, une seule fois.
    if (brainExe && claudePending()) {
      await clearClaudePending()
      if (!(await claudeReady(brainExe))) {
        emit({ type: "notice", level: "info", message: "Connexion de votre abonnement Claude : suivez la fenêtre qui s'ouvre." })
        void connectClaude(brainExe)
      }
    }
  }

  // Oreille (reconnaissance de la parole) : si son installation avait ete remise a plus tard, on la reprend en fond.
  if (!earsReady()) void ensureEars(() => {}).catch(() => {})

  try {
    await session.start()
  } catch (error) {
    console.error("[jarvis] démarrage de session:", error)
    emit({ type: "state", status: "error" })
    emit({
      type: "notice",
      level: "error",
      message: error instanceof Error ? error.message : String(error)
    })
  }

  if (process.env.JARVIS_NO_VOICE !== "1") {
    voice.start()
  } else {
    emit({ type: "voice", state: "off" })
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on("will-quit", () => {
  globalShortcut.unregisterAll()
  voice?.stop()
  alarms?.stop()
  stopTodoReminders()
  uiBridge?.stop()
  mobile?.stop()
  proactive?.stop()
  void session?.stop()
})

app.on("second-instance", () => {
  if (!win) return
  if (!win.isVisible()) win.show()
  win.focus()
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
