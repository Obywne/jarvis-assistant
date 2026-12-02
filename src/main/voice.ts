import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { existsSync } from "node:fs"

/**
 * Entrée vocale temps réel via le moteur de reconnaissance Windows (System.Speech).
 * 100 % local, français, quasi instantané - indispensable sur ce CPU.
 *
 * Un process PowerShell maintient le moteur et écrit une ligne JSON par phrase :
 *   {"ready":true}
 *   {"text":"...","confidence":0.62}
 *   {"error":"..."}
 *
 * Le mode whisper (plus précis mais ~25 s/phrase ici) reste disponible via STT_ENGINE=whisper.
 */

export type Heard = { text: string; confidence: number; grammar?: string; wav?: string; duration?: number }

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -AssemblyName System.Speech

$culture = New-Object System.Globalization.CultureInfo('fr-FR')
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)

# Grammaires du mot d'éveil : la dictée française transcrit mal « Jarvis »
# (« jeu est », « j'arrive »…). Une grammaire dédiée le reconnaît de façon fiable.
$names = New-Object System.Speech.Recognition.Choices
foreach ($n in @('Jarvis', 'Djarvis', 'Jarvisse')) { $names.Add($n) }

$wakeOnly = [System.Speech.Recognition.GrammarBuilder]::new()
$wakeOnly.Culture = $culture
$wakeOnly.Append($names)
$g1 = [System.Speech.Recognition.Grammar]::new($wakeOnly)
$g1.Name = 'wake'
$g1.Priority = 2
$engine.LoadGrammar($g1)

$wakeCmd = [System.Speech.Recognition.GrammarBuilder]::new()
$wakeCmd.Culture = $culture
$wakeCmd.Append($names)
$wakeCmd.AppendDictation()
$g2 = [System.Speech.Recognition.Grammar]::new($wakeCmd)
$g2.Name = 'wakecmd'
$g2.Priority = 1
$engine.LoadGrammar($g2)

$dict = New-Object System.Speech.Recognition.DictationGrammar
$dict.Name = 'dictation'
$engine.LoadGrammar($dict)
$engine.MaxAlternates = 3
# Court : le mot d'éveil doit déclencher vite. La commande, elle, est
# enregistrée par l'interface, qui gère ses propres pauses.
$engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(380)
$engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(520)
$slot = 0
$engine.BabbleTimeout = [TimeSpan]::FromSeconds(5)
$engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(120)

$wave = $env:JARVIS_STT_WAV
try {
    if ($wave -and (Test-Path $wave)) {
        $engine.SetInputToWaveFile($wave)
    } else {
        $engine.SetInputToDefaultAudioDevice()
    }
} catch {
    $payload = @{ error = $_.Exception.Message } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($payload)
    [Console]::Out.Flush()
    exit 2
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
    try {
        $result = $engine.Recognize()
    } catch {
        if ($wave) { break }
        $payload = @{ error = $_.Exception.Message } | ConvertTo-Json -Compress
        [Console]::Out.WriteLine($payload)
        [Console]::Out.Flush()
        Start-Sleep -Milliseconds 800
        try {
            $engine.SetInputToDefaultAudioDevice()
        } catch {
            break
        }
        continue
    }

    if ($null -eq $result) {
        if ($wave) { break }
        continue
    }

    # Audio de la phrase -> WAV, retranscrit ensuite par Whisper (bien plus fiable).
    $wavOut = $null
    $duration = 0
    try {
        if ($result.Audio) {
            $duration = [math]::Round($result.Audio.Duration.TotalSeconds, 2)
            $wavOut = Join-Path $env:TEMP ("jarvis-utt-{0}.wav" -f $slot)
            $slot = ($slot + 1) % 6
            $fs = [IO.File]::Create($wavOut)
            $result.Audio.WriteToWaveStream($fs)
            $fs.Close()
        }
    } catch { $wavOut = $null }

    $payload = @{
        text = $result.Text
        confidence = [math]::Round($result.Confidence, 3)
        grammar = $result.Grammar.Name
        wav = $wavOut
        duration = $duration
    } | ConvertTo-Json -Compress

    [Console]::Out.WriteLine($payload)
    [Console]::Out.Flush()
}

[Console]::Out.WriteLine('{"done":true}')
[Console]::Out.Flush()
$engine.Dispose()
`

function encoded(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64")
}

export class VoiceInput {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ""
  private stopped = true
  private restarts = 0
  private generation = 0
  private restartTimer: NodeJS.Timeout | null = null
  private readyTimer: NodeJS.Timeout | null = null
  private lastError = ""
  private readonly fileMode = Boolean(process.env.JARVIS_STT_WAV && existsSync(process.env.JARVIS_STT_WAV))

  constructor(
    private readonly onResult: (heard: Heard) => void,
    private readonly onStatus: (state: "ready" | "off" | "error", detail?: string) => void
  ) {}

  start() {
    this.stopped = false
    this.restarts = 0
    this.kill()
    this.spawnEngine()
  }

  stop() {
    this.stopped = true
    this.kill()
  }

  /** Arrête le process courant sans empêcher une nouvelle tentative. */
  private kill() {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.readyTimer) {
      clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
    this.generation += 1
    const child = this.child
    this.child = null
    this.buffer = ""
    if (child) {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Échec non définitif : le micro peut simplement être occupé par un autre
   * logiciel, ou le pilote audio pas encore prêt au démarrage. On prévient
   * l'UI mais on retente tout seul, sans attendre que monsieur clique.
   */
  private fail(detail: string) {
    this.kill()
    this.onStatus("error", detail)
    if (this.stopped) return
    const delay = Math.min(15000 * Math.max(this.restarts, 1), 60000)
    this.restarts += 1
    this.restartTimer = setTimeout(() => this.spawnEngine(), delay)
  }

  get running(): boolean {
    return this.child !== null
  }

  private spawnEngine() {
    if (this.stopped) return

    const gen = ++this.generation
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(SCRIPT)],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
    )

    this.child = child
    this.buffer = ""

    // Le moteur est parfois lent à charger ses grammaires au démarrage du PC :
    // on lui laisse largement le temps avant de le déclarer indisponible.
    this.readyTimer = setTimeout(() => {
      if (gen !== this.generation) return
      this.fail("Micro indisponible, nouvelle tentative en cours.")
    }, 25000)

    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => this.consume(chunk))

    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (chunk: string) => {
      const text = chunk.trim()
      if (text) this.lastError = text.slice(-500)
    })

    child.on("error", (error) => {
      this.lastError = error.message
    })

    child.on("exit", (code) => {
      if (gen !== this.generation) return
      this.child = null
      if (this.stopped) return

      // Mode test : un fichier WAV est reconnu une fois puis le moteur s'arrête.
      if (this.fileMode) {
        this.stopped = true
        this.onStatus("off")
        return
      }

      // Code 2 = SetInputToDefaultAudioDevice a échoué (micro occupé ou absent).
      if (code === 2) {
        this.fail("Aucun microphone disponible. Nouvelle tentative en cours.")
        return
      }

      // Micro débranché / absent : on ralentit la cadence au lieu d'abandonner.
      const deviceIssue = /audio|micro|périph|device|input/i.test(this.lastError)
      if (deviceIssue && this.restarts >= 2) {
        this.fail("Aucun microphone disponible")
        return
      }

      this.restarts += 1
      if (this.restarts > 8) {
        this.onStatus("error", this.lastError || `Reconnaissance arrêtée (code ${code})`)
        return
      }

      this.restartTimer = setTimeout(() => this.spawnEngine(), Math.min(1000 * this.restarts, 5000))
    })
  }

  private consume(chunk: string) {
    this.buffer += chunk
    const lines = this.buffer.split(/\r?\n/)
    this.buffer = lines.pop() ?? ""

    for (const line of lines) {
      const payload = line.trim()
      if (!payload) continue

      let message: any
      try {
        message = JSON.parse(payload)
      } catch {
        continue
      }

      if (message.ready) {
        if (this.readyTimer) {
          clearTimeout(this.readyTimer)
          this.readyTimer = null
        }
        this.restarts = 0
        this.lastError = ""
        this.onStatus("ready")
        continue
      }

      if (typeof message.error === "string") {
        this.lastError = message.error
        if (/audio|entrée|micro|périph|device|input/i.test(message.error)) {
          this.fail("Aucun microphone disponible. Branche un micro puis réactive l'écoute.")
          return
        }
        continue
      }

      if (typeof message.text === "string" && message.text.trim()) {
        this.onResult({
          text: message.text.trim(),
          confidence: Number(message.confidence ?? 0),
          grammar: typeof message.grammar === "string" ? message.grammar : undefined,
          wav: typeof message.wav === "string" ? message.wav : undefined,
          duration: Number(message.duration ?? 0)
        })
      }
    }
  }
}

/** Mode de test hors micro : reconnaît un fichier WAV et renvoie les phrases. */
export function recognizeFile(wav: string): Promise<Heard[]> {
  return new Promise((resolve) => {
    if (!existsSync(wav)) return resolve([])
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(SCRIPT)],
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, JARVIS_STT_WAV: wav }
      }
    )

    const results: Heard[] = []
    let buffer = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        try {
          const message = JSON.parse(line)
          if (typeof message.text === "string") {
            results.push({ text: message.text, confidence: Number(message.confidence ?? 0), grammar: message.grammar })
          }
        } catch {
          /* ignore */
        }
      }
    })
    child.on("exit", () => resolve(results))
    child.on("error", () => resolve(results))
  })
}
