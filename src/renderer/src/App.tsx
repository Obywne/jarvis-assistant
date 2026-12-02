import { useCallback, useEffect, useRef, useState } from "react"
import type { JarvisEvent, JarvisStatus } from "../../shared/types"
import { Reactor } from "./visuals/Reactor"
import { Hud } from "./ui/Hud"
import { Stream, type TranscriptItem } from "./ui/Stream"
import { Feed, type ActionItem } from "./ui/Feed"
import { CommandBar } from "./ui/CommandBar"
import { VoicePanel } from "./ui/VoicePanel"
import { ListenOverlay } from "./ui/ListenOverlay"
import { Frame } from "./ui/Frame"
import { HoloLayer } from "./ui/HoloLayer"
import { BootSequence } from "./ui/BootSequence"
import { AlarmAlert } from "./ui/AlarmAlert"
import { SentinelWatcher } from "./ui/SentinelWatcher"
import { ForgeOverlay } from "./ui/ForgeOverlay"
import { enrollFace } from "./face/enroll"
import { VoiceCapture } from "./voice/capture"
import { VoiceEngine } from "./voice/engine"
import { SentenceSplitter } from "./voice/sentences"
import { WindowLayer } from "./apps/WindowLayer"
import type { ShellTrace } from "./apps/TerminalApp"
import { useAppWindows } from "./apps/useAppWindows"
import type { PanelData } from "../../shared/panel"
import type { CalcSeed, ExplorerSeed, GlobeSeed, MirrorSeed, NotepadSeed, PlayerSeed, TerminalSeed } from "./apps/types"

const STATE_INDEX: Record<JarvisStatus, number> = {
  boot: 0,
  idle: 0,
  listening: 1,
  thinking: 2,
  speaking: 3,
  error: 0
}

const MAX_LINES = 60
const MAX_ACTIONS = 40

const trim = (items: TranscriptItem[]) => items.slice(-MAX_LINES)

export function App() {
  const [booted, setBooted] = useState(false)
  const [agentBusy, setAgentBusy] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [listening, setListening] = useState(false)
  const [failed, setFailed] = useState(false)
  const capture = useRef(new VoiceCapture())
  const [wake, setWake] = useState<{
    phase: "hidden" | "listening" | "transcribing" | "heard"
    heard: string
    timeoutMs: number
    id: number
  }>(
    { phase: "hidden", heard: "", timeoutMs: 8000, id: 0 }
  )
  const pttRef = useRef(false)

  const [items, setItems] = useState<TranscriptItem[]>([])
  const [actions, setActions] = useState<ActionItem[]>([])
  const [model, setModel] = useState("-")
  const [metrics, setMetrics] = useState({ cpu: 0, mem: 0 })
  const [voiceState, setVoiceState] = useState<"ready" | "off" | "error">("off")
  const [voicePanel, setVoicePanel] = useState(false)
  const [notice, setNotice] = useState<{ id: number; level: "info" | "error"; message: string } | null>(null)
  const [notepadSeed, setNotepadSeed] = useState<NotepadSeed | null>(null)
  const [explorerSeed, setExplorerSeed] = useState<ExplorerSeed | null>(null)
  const [calcSeed, setCalcSeed] = useState<CalcSeed | null>(null)
  const [terminalSeed, setTerminalSeed] = useState<TerminalSeed | null>(null)
  const [mirrorSeed, setMirrorSeed] = useState<MirrorSeed | null>(null)
  const [playerSeed, setPlayerSeed] = useState<PlayerSeed | null>(null)
  const [globeSeed, setGlobeSeed] = useState<GlobeSeed | null>(null)
  const [sentinel, setSentinel] = useState(false)
  const [panel, setPanel] = useState<PanelData | null>(null)
  const [trace, setTrace] = useState<ShellTrace | null>(null)
  const traceSeq = useRef(0)
  const [alarm, setAlarm] = useState<{ id: string; label: string; at: number } | null>(null)

  const {
    windows,
    open: openApp,
    close: closeApp,
    focus: focusApp,
    minimize: minimizeApp,
    toggleMax: toggleApp,
    move: moveApp,
    resize: resizeApp,
    tileAll: tileAllApps
  } = useAppWindows()

  const voice = useRef<VoiceEngine | null>(null)
  const splitter = useRef(new SentenceSplitter())
  const spokenChars = useRef(0)
  const voiceOn = useRef(true)
  // Demande venue du telephone : c'est lui qui dit la reponse. Le PC reste muet
  // pendant trois minutes (la meme fenetre que celle ou le telephone parle), ou
  // jusqu'a la prochaine demande faite sur le PC.
  const phoneSpeaksUntil = useRef(0)
  const phoneSpeaks = () => Date.now() < phoneSpeaksUntil.current

  useEffect(() => {
    voice.current = new VoiceEngine((value) => setSpeaking(value))
    const boot = setTimeout(() => voice.current?.chime("boot"), 350)
    return () => {
      clearTimeout(boot)
      voice.current?.stop()
    }
  }, [])

  const getLevel = useCallback(() => {
    const engine = voice.current
    if (!engine) return 0
    return Math.max(engine.getLevel(), engine.getMicLevel(), capture.current.getLevel())
  }, [])

  useEffect(() => {
    const off = window.jarvis.onEvent((event: JarvisEvent) => {
      switch (event.type) {
        case "state":
          if (event.status === "thinking") {
            setAgentBusy(true)
            setBooted(true)
          }
          if (event.status === "idle") {
            setAgentBusy(false)
            setBooted(true)
          }
          if (event.status === "error") {
            setBooted(true)
            setFailed(true)
          }
          break

        case "user":
          phoneSpeaksUntil.current = event.from === "phone" ? Date.now() + 3 * 60_000 : 0
          splitter.current = new SentenceSplitter()
          spokenChars.current = 0
          setItems((prev) =>
            trim([...prev, { kind: "user", id: event.id, text: event.text, at: Date.now() }])
          )
          break

        // Conversation d'avant le redémarrage : affichée, jamais prononcée.
        case "history":
          setItems((prev) =>
            prev.length
              ? prev
              : event.items.map((entry, i) =>
                  entry.role === "user"
                    ? { kind: "user" as const, id: `hist_${i}`, text: entry.text, at: entry.at }
                    : { kind: "assistant" as const, id: `hist_${i}`, text: entry.text, at: entry.at, done: true }
                )
          )
          break

        case "assistant_start":
          splitter.current = new SentenceSplitter()
          spokenChars.current = 0
          break

        case "assistant_delta":
          setItems((prev) => {
            const last = prev[prev.length - 1]
            if (last && last.kind === "assistant" && last.id === event.id) {
              return [...prev.slice(0, -1), { ...last, text: last.text + event.delta }]
            }
            return trim([
              ...prev,
              { kind: "assistant", id: event.id, text: event.delta, at: Date.now(), done: false }
            ])
          })

          if (voiceOn.current && !phoneSpeaks()) {
            for (const sentence of splitter.current.push(event.delta)) {
              spokenChars.current += sentence.length
              void voice.current?.speak(sentence)
            }
          }
          break

        case "assistant_end": {
          setItems((prev) => {
            const index = prev.findIndex((item) => item.kind === "assistant" && item.id === event.id)
            if (index >= 0) {
              const copy = prev.slice()
              const target = copy[index] as Extract<TranscriptItem, { kind: "assistant" }>
              copy[index] = { ...target, text: event.text || target.text, done: true }
              return copy
            }
            return trim([
              ...prev,
              { kind: "assistant", id: event.id, text: event.text, at: Date.now(), done: true }
            ])
          })

          if (voiceOn.current && !phoneSpeaks()) {
            const rest = splitter.current.flush()
            if (rest) {
              spokenChars.current += rest.length
              void voice.current?.speak(rest)
            } else if (spokenChars.current === 0 && event.text.trim()) {
              void voice.current?.speak(event.text)
            }
          }
          break
        }

        case "tool_start":
          setActions((prev) => [
            ...prev.slice(-MAX_ACTIONS),
            {
              id: event.id,
              name: event.name,
              status: "running",
              startedAt: Date.now()
            }
          ])
          break

        case "tool_call":
          setActions((prev) => {
            if (prev.some((action) => action.id === event.id)) {
              return prev.map((action) =>
                action.id === event.id ? { ...action, input: event.input } : action
              )
            }
            return [
              ...prev.slice(-MAX_ACTIONS),
              { id: event.id, name: "outil", status: "running", input: event.input, startedAt: Date.now() }
            ]
          })
          break

        case "tool_end":
          setActions((prev) =>
            prev.map((action) =>
              action.id === event.id
                ? {
                    ...action,
                    status: event.status,
                    output: event.output ?? action.output,
                    error: event.error,
                    endedAt: Date.now()
                  }
                : action
            )
          )
          break

        case "permission":
          setActions((prev) => [
            ...prev.slice(-MAX_ACTIONS),
            {
              id: event.id,
              name: `PERMISSION · ${event.action}`,
              status: "ok",
              output: event.resources.join("\n"),
              startedAt: Date.now(),
              endedAt: Date.now()
            }
          ])
          break

        case "model":
          setModel(event.name)
          break

        case "wake":
          if (event.active) {
            voice.current?.stop()
            voice.current?.chime("wake")
            setWake({ phase: "listening", heard: "", timeoutMs: 6000, id: Date.now() })
            // Enregistre la commande entière (avec pré-écoute) puis Whisper la retranscrit.
            void capture.current
              .record()
              .then((wav) => {
                if (wav) setWake((prev) => (prev.phase === "listening" ? { ...prev, phase: "transcribing" } : prev))
                return window.jarvis.command(wav)
              })
              .catch(() => window.jarvis.command(null))
          } else {
            capture.current.cancel()
            setWake((prev) => {
              // fin d'écoute sans commande : petit son de mise en veille
              if (prev.phase === "listening" || prev.phase === "transcribing") {
                voice.current?.chime("sleep")
                return { ...prev, phase: "hidden" }
              }
              return prev
            })
          }
          break

        case "heard":
          if (event.accepted) {
            voice.current?.chime("ack")
            setWake((prev) => ({ ...prev, phase: "heard", heard: event.text, id: Date.now() }))
          }
          break

        case "voice":
          setVoiceState(event.state)
          break

        case "voice_panel":
          setVoicePanel(true)
          break

        case "halt":
          voice.current?.stop()
          voice.current?.stopAlarm()
          setAlarm(null)
          setSpeaking(false)
          setAgentBusy(false)
          break

        case "app_open":
          setBooted(true)
          openApp(event.app)
          break

        case "app_close":
          closeApp(event.app)
          break

        case "notepad_set":
          openApp("notepad")
          setNotepadSeed({
            text: event.text,
            append: Boolean(event.append),
            id: Date.now()
          })
          break

        case "explorer_open":
          openApp("explorer")
          setExplorerSeed({ path: event.path, id: Date.now() })
          break

        case "calc_eval":
          openApp("calculator")
          setCalcSeed({ expression: event.expression, id: Date.now() })
          break

        case "terminal_run":
          openApp("terminal")
          setTerminalSeed({ command: event.command, id: Date.now() })
          break

        case "alarm_alert":
          setBooted(true)
          setAlarm({ id: event.id, label: event.label, at: event.at })
          voice.current?.stop()
          void voice.current?.alarm()
          break

        case "ack":
          // Prononcé seul, sans entrer dans la transcription : c'est un
          // comblement d'attente, pas une réponse.
          if (voiceOn.current && !phoneSpeaks()) void voice.current?.speak(event.text)
          break

        case "shell_trace":
          // Le terminal s'ouvre de lui-même : monsieur voit ce que JARVIS tape.
          openApp("terminal")
          setTrace({ ...event, seq: ++traceSeq.current })
          break

        case "panel_show":
          setPanel(event.panel)
          openApp("panel")
          break

        case "mirror_open":
          openApp("mirror")
          setMirrorSeed({ match: event.match, id: Date.now() })
          break

        case "player_open":
          openApp("player")
          setPlayerSeed({ folder: event.folder, id: Date.now() })
          break

        case "dashboard_open":
          openApp("dashboard")
          break

        case "globe_focus":
          openApp("globe")
          setGlobeSeed({ place: event.place, id: Date.now() })
          break

        case "sentinel":
          setSentinel(event.active)
          break

        case "face_enroll":
          void enrollFace((message) => setNotice({ id: Date.now(), level: "info", message })).then((result) => {
            setNotice({ id: Date.now(), level: "info", message: result })
            if (voiceOn.current) void voice.current?.speak(result)
          })
          break

        case "metrics":
          setMetrics({ cpu: event.cpu, mem: event.mem })
          break

        case "notice":
          if (event.level === "error") voice.current?.chime("alert")
          setNotice({ id: Date.now(), level: event.level, message: event.message })
          break
      }
    })

    return off
  }, [])

  // « Commande reçue » reste affiché un instant puis laisse place à l'analyse.
  useEffect(() => {
    if (wake.phase !== "heard") return
    const id = setTimeout(() => setWake((prev) => ({ ...prev, phase: "hidden" })), 2200)
    return () => clearTimeout(id)
  }, [wake.phase, wake.id])

  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 7000)
    return () => clearTimeout(id)
  }, [notice])

  // Rattrapage de l'état : le démarrage de session peut précéder le renderer,
  // donc les événements « model » / « voice » précoces seraient perdus.
  useEffect(() => {
    let alive = true
    void window.jarvis
      .snapshot()
      .then((snap) => {
        if (!alive) return
        if (snap.model) setModel(snap.model)
        setVoiceState(snap.voice)
        if (snap.status !== "boot") setBooted(true)
        if (snap.status === "thinking") setAgentBusy(true)
        if (snap.status === "error") setFailed(true)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    void window.jarvis.speaking(speaking)
  }, [speaking])

  // Batterie : relevée via Chromium et transmise au processus principal, qui
  // peut ainsi répondre instantanément sans lancer de commande Windows.
  useEffect(() => {
    const api = (navigator as Navigator & { getBattery?: () => Promise<any> }).getBattery
    if (!api) return
    let stop = () => {}
    void api
      .call(navigator)
      .then((batt: any) => {
        const push = () => void window.jarvis.battery(batt.level, batt.charging)
        push()
        batt.addEventListener("levelchange", push)
        batt.addEventListener("chargingchange", push)
        stop = () => {
          batt.removeEventListener("levelchange", push)
          batt.removeEventListener("chargingchange", push)
        }
      })
      .catch(() => {})
    return () => stop()
  }, [])

  // Micro de capture ouvert tant que la voix est active (pré-écoute permanente, locale).
  useEffect(() => {
    if (voiceState !== "ready") {
      capture.current.stop()
      return
    }
    void capture.current.start().catch((error) => console.warn("[jarvis] capture micro:", error))
  }, [voiceState])

  const micReady = voiceState === "ready"
  const awake = wake.phase === "listening" || wake.phase === "transcribing"

  const toggleVoice = () => {
    void window.jarvis.voice(!micReady)
  }

  const send = (text: string) => {
    voice.current?.stop()
    voice.current?.chime("ack")
    splitter.current = new SentenceSplitter()
    spokenChars.current = 0
    setAgentBusy(true)
    void window.jarvis.send(text)
  }

  const editText = (path: string, content: string) => {
    openApp("notepad")
    setNotepadSeed({ text: content, append: false, path, id: Date.now() })
  }

  const reloadVoice = () => {
    void voice.current?.reloadVoice()
  }

  const previewVoice = async () => {
    await voice.current?.reloadVoice()
    voice.current?.stop()
    voice.current?.speak(
      "Système en ligne, monsieur. Tous les sous-systèmes sont opérationnels. Je suis à votre entière disposition."
    )
  }

  const status: JarvisStatus = failed
    ? "error"
    : !booted
      ? "boot"
      : speaking
        ? "speaking"
        : agentBusy
          ? "thinking"
          : listening || awake
            ? "listening"
            : "idle"

  return (
    <div
      className="app"
      data-status={status}
      data-awake={awake ? "1" : undefined}
      data-heavy={windows.some((w) => w.app === "mirror" && !w.minimized) ? "1" : undefined}
    >
      <Reactor
        getLevel={getLevel}
        state={STATE_INDEX[status]}
        paused={windows.some((w) => w.app === "mirror" && !w.minimized)}
      />
      <div className="fx-grid" aria-hidden />
      <div className="fx-scan" aria-hidden />
      <div className="fx-vignette" aria-hidden />

      <Frame status={status} metrics={metrics} level={getLevel} />
      <HoloLayer status={status} metrics={metrics} model={model} />
      <BootSequence />

      <Hud status={status} model={model} metrics={metrics} voice={voiceState} />

      <ListenOverlay
        phase={wake.phase}
        heard={wake.heard}
        timeoutMs={wake.timeoutMs}
        wakeId={wake.id}
        getLevel={getLevel}
      />

      <main className="stage">
        {items.length === 0 && (
          <p className="stage-hint">Système en ligne. Que puis-je faire, monsieur ?</p>
        )}
        <Stream items={items} />
      </main>

      <Feed actions={actions} />

      <WindowLayer
        windows={windows}
        metrics={metrics}
        model={model}
        voice={voiceState}
        notepadSeed={notepadSeed}
        explorerSeed={explorerSeed}
        calcSeed={calcSeed}
        terminalSeed={terminalSeed}
        mirrorSeed={mirrorSeed}
        playerSeed={playerSeed}
        globeSeed={globeSeed}
        panel={panel}
        trace={trace}
        onOpen={openApp}
        onClose={closeApp}
        onFocus={focusApp}
        onMinimize={minimizeApp}
        onToggleMax={toggleApp}
        onMove={moveApp}
        onResize={resizeApp}
        onEditText={editText}
        onSend={send}
        onTileAll={tileAllApps}
      />

      <CommandBar
        busy={agentBusy}
        onSend={send}
        voiceState={voiceState}
        onToggleVoice={toggleVoice}
        onOpenVoice={() => setVoicePanel(true)}
        onMicDown={() => {
          voice.current?.stop()
          setListening(true)
          pttRef.current = true
          void window.jarvis.ptt(true)
          void voice.current?.startMic().catch(() => setListening(false))
        }}
        onMicUp={() => {
          setListening(false)
          pttRef.current = false
          void window.jarvis.ptt(false)
          setTimeout(() => voice.current?.stopMic(), 1500)
        }}
      />

      <ForgeOverlay />

      <SentinelWatcher
        active={sentinel}
        onState={(message, error) => setNotice({ id: Date.now(), level: error ? "error" : "info", message })}
      />

      {voicePanel && (
        <VoicePanel
          onClose={() => setVoicePanel(false)}
          onChanged={reloadVoice}
          onPreview={previewVoice}
        />
      )}

      {alarm && (
        <AlarmAlert
          label={alarm.label}
          at={alarm.at}
          onDismiss={(auto) => {
            voice.current?.stopAlarm()
            setAlarm(null)
            if (auto) {
              // Personne n'a répondu : on le laisse écrit à l'écran, puisque
              // monsieur n'était manifestement pas là pour l'entendre.
              setNotice({
                id: Date.now(),
                level: "info",
                message: `Alarme « ${alarm.label} » interrompue après 5 minutes sans réponse.`
              })
              return
            }
            // La voix reprend la main une fois le vacarme coupé.
            if (voiceOn.current) void voice.current?.speak(`Alarme acquittée, monsieur : ${alarm.label}.`)
          }}
        />
      )}

      {notice && (
        <div key={notice.id} className={`toast${notice.level === "error" ? " toast-error" : ""}`}>
          {notice.message}
        </div>
      )}
    </div>
  )
}
