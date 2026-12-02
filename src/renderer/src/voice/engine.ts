/**
 * Moteur vocal JARVIS.
 *
 * Chaîne : TTS (Edge) → Web Audio :
 *   highpass 82 Hz → chaleur +3 dB @150 → creux −2,5 dB @460
 *   → présence +2,5 dB @4,2 k → dé-essage −3 dB @7,6 k → compression 4:1
 *   → doublage 18 ms + réverbération de pièce 0,42 s
 *   → master → analyser → enceintes
 *
 * Parti pris : dans le film, JARVIS n'a rien de robotique. Son étrangeté
 * vient d'une diction égale et d'une présence spatiale, pas d'effets
 * synthétiques. D'où le retrait de la modulation en anneau.
 *
 * L'analyser alimente le réacteur 3D : le son et l'image ont la même source.
 */

type SpeakingListener = (speaking: boolean) => void

import type { VoiceState } from "../../../shared/types"

function sanitize(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, "lien")
    .replace(/[*_#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function impulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate
  const length = Math.max(1, Math.floor(rate * seconds))
  const buffer = ctx.createBuffer(2, length, rate)

  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i += 1) {
      const t = i / length
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay)
    }
  }
  return buffer
}

export class VoiceEngine {
  private ctx: AudioContext | null = null
  private input: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private micAnalyser: AnalyserNode | null = null
  private micStream: MediaStream | null = null
  private queue: string[] = []
  private playing = false
  private current: AudioBufferSourceNode | null = null
  private smoothed = 0
  private micSmoothed = 0
  private buffers = new WeakMap<AnalyserNode, Uint8Array<ArrayBuffer>>()
  private alarmBus: GainNode | null = null
  private alarmNodes: OscillatorNode[] = []
  private alarmTimer: number | null = null
  private alarmFile: AudioBufferSourceNode | null = null
  private settings: VoiceState | null = null
  private bodyNode: BiquadFilterNode | null = null
  private boxyNode: BiquadFilterNode | null = null
  private presenceNode: BiquadFilterNode | null = null

  constructor(private readonly onSpeaking: SpeakingListener) {}

  private read(analyser: AnalyserNode, gain: number): number {
    let data = this.buffers.get(analyser)
    if (!data || data.length !== analyser.fftSize) {
      data = new Uint8Array(analyser.fftSize)
      this.buffers.set(analyser, data)
    }
    analyser.getByteTimeDomainData(data)

    let sum = 0
    for (let i = 0; i < data.length; i += 1) {
      const x = (data[i] - 128) / 128
      sum += x * x
    }
    return Math.min(1, Math.sqrt(sum / data.length) * gain)
  }

  private async ensure(): Promise<AudioContext> {
    if (this.ctx) {
      if (this.ctx.state === "suspended") await this.ctx.resume()
      return this.ctx
    }

    const ctx = new AudioContext()
    const input = ctx.createGain()

    const highpass = ctx.createBiquadFilter()
    highpass.type = "highpass"
    highpass.frequency.value = 72
    highpass.Q.value = 0.7

    const body = ctx.createBiquadFilter()
    body.type = "lowshelf"
    body.frequency.value = 135
    body.gain.value = 3.4
    this.bodyNode = body

    // Creux dans le médium « boîteux » : dégage la voix sans l'amaigrir.
    const boxy = ctx.createBiquadFilter()
    boxy.type = "peaking"
    boxy.frequency.value = 480
    boxy.Q.value = 1.0
    boxy.gain.value = -2.6
    this.boxyNode = boxy

    // Présence : l'articulation nette et posée du personnage.
    const presence = ctx.createBiquadFilter()
    presence.type = "peaking"
    presence.frequency.value = 3400
    presence.Q.value = 0.95
    presence.gain.value = 2.6
    this.presenceNode = presence

    // Adoucit les sifflantes que la présence vient d'accentuer.
    const deess = ctx.createBiquadFilter()
    deess.type = "highshelf"
    deess.frequency.value = 7200
    deess.gain.value = -3.2

    // Compression plus ferme : JARVIS ne hausse jamais le ton.
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -25
    compressor.knee.value = 12
    compressor.ratio.value = 3.5
    compressor.attack.value = 0.004
    compressor.release.value = 0.24

    // Saturation douce (tanh) : le « vernis » du haut-parleur cinématographique.
    const drive = ctx.createWaveShaper()
    const curve = new Float32Array(1024)
    for (let index = 0; index < 1024; index += 1) {
      const x = (index / 1023) * 2 - 1
      curve[index] = Math.tanh(x * 1.5) / Math.tanh(1.5)
    }
    drive.curve = curve
    drive.oversample = "2x"

    const postDrive = ctx.createGain()
    postDrive.gain.value = 0.86

    /*
     * Doublage très court (18 ms, faible niveau) : donne une présence
     * légèrement irréelle, « pas tout à fait humaine », sans effet robotique.
     * C'est ce qui remplace l'ancienne modulation en anneau, dont le
     * bourdonnement à 31 Hz sonnait synthétique à bon marché.
     */
    const double = ctx.createDelay(0.05)
    double.delayTime.value = 0.014
    const doubleGain = ctx.createGain()
    doubleGain.gain.value = 0.12

    const dry = ctx.createGain()
    dry.gain.value = 0.9
    const wet = ctx.createGain()
    wet.gain.value = 0.085

    // Réverbération courte : une pièce, pas une cathédrale. JARVIS parle
    // depuis les enceintes de l'atelier, il n'est pas au fond d'un hall.
    const reverb = ctx.createConvolver()
    reverb.buffer = impulse(ctx, 0.34, 3.0)

    const master = ctx.createGain()
    master.gain.value = 0.95

    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.72

    input.connect(highpass)
    highpass.connect(body)
    body.connect(boxy)
    boxy.connect(presence)
    presence.connect(deess)
    deess.connect(compressor)

    compressor.connect(drive)
    drive.connect(postDrive)

    postDrive.connect(dry)
    dry.connect(master)

    postDrive.connect(double)
    double.connect(doubleGain)
    doubleGain.connect(master)

    postDrive.connect(reverb)
    reverb.connect(wet)
    wet.connect(master)

    master.connect(analyser)
    analyser.connect(ctx.destination)

    this.ctx = ctx
    this.input = input
    this.analyser = analyser
    return ctx
  }

  async reloadVoice(): Promise<VoiceState | null> {
    try {
      this.settings = await window.jarvis.voiceGet()
    } catch {
      /* le moteur garde ses réglages précédents */
    }
    return this.settings
  }

  /** Ajuste la couleur du DSP selon la profondeur choisie. */
  private applyProfile(settings: VoiceState | null) {
    if (!settings) return
    const deep = settings.depth < 0.948
    if (this.bodyNode) this.bodyNode.gain.value = deep ? 4.4 : 3.4
    if (this.boxyNode) this.boxyNode.gain.value = deep ? -3.4 : -2.6
    if (this.presenceNode) this.presenceNode.gain.value = deep ? 2.1 : 2.8
  }

  async speak(text: string) {
    const clean = sanitize(text)
    if (!clean) return
    this.queue.push(clean)
    void this.pump()
  }

  /**
   * Fanfare d'alarme : motif héroïque original, composé ici en synthèse.
   *
   * La bande originale du film est protégée - on ne la diffuse pas. Ce motif
   * en reprend l'esprit : cuivres saturés, quarte ascendante, rythme martelé.
   * Il tourne en boucle jusqu'à ce que monsieur acquitte l'alerte.
   */
  async alarm() {
    const ctx = await this.ensure()
    this.stopAlarm()

    // Sonnerie fournie par monsieur : elle prime sur la fanfare de synthèse.
    try {
      const encoded = await window.jarvis.alarmSound()
      if (encoded) {
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
        const buffer = await ctx.decodeAudioData(bytes.buffer)
        const gain = ctx.createGain()
        gain.gain.value = 0.85
        gain.connect(this.analyser ?? ctx.destination)
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.loop = true
        source.connect(gain)
        source.start()
        this.alarmBus = gain
        this.alarmFile = source
        return
      }
    } catch (error) {
      console.warn("[jarvis] sonnerie personnelle:", error)
    }

    const bus = ctx.createGain()
    bus.gain.value = 0.0001
    // Contourne la chaîne vocale : la fanfare doit rester franche et sèche.
    bus.connect(this.analyser ? this.analyser : ctx.destination)
    bus.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.4)
    this.alarmBus = bus

    // Mi grave et ses harmoniques : assise du motif.
    const ROOT = 82.41
    const bar = 1.9

    const stab = (at: number, mult: number, dur: number, level: number) => {
      for (const [ratio, gain] of [
        [1, 1],
        [1.5, 0.55],
        [2, 0.4]
      ] as const) {
        const osc = ctx.createOscillator()
        osc.type = "sawtooth"
        osc.frequency.value = ROOT * mult * ratio

        const filter = ctx.createBiquadFilter()
        filter.type = "lowpass"
        filter.frequency.setValueAtTime(900, at)
        filter.frequency.exponentialRampToValueAtTime(2600, at + 0.08)
        filter.Q.value = 2

        const env = ctx.createGain()
        env.gain.setValueAtTime(0.0001, at)
        env.gain.exponentialRampToValueAtTime(level * gain, at + 0.02)
        env.gain.exponentialRampToValueAtTime(0.0001, at + dur)

        osc.connect(filter)
        filter.connect(env)
        env.connect(bus)
        osc.start(at)
        osc.stop(at + dur + 0.05)
        this.alarmNodes.push(osc)
      }
    }

    const loop = (start: number) => {
      // Mesure 1 : trois coups martelés sur la fondamentale.
      stab(start, 1, 0.3, 0.5)
      stab(start + 0.38, 1, 0.3, 0.45)
      stab(start + 0.76, 1, 0.22, 0.4)
      // Mesure 2 : quarte ascendante puis octave - la montée héroïque.
      stab(start + 1.0, 4 / 3, 0.34, 0.5)
      stab(start + 1.38, 1.5, 0.5, 0.55)
    }

    const begin = ctx.currentTime + 0.05
    for (let i = 0; i < 4; i++) loop(begin + i * bar)

    // Relance tant que l'alerte n'est pas acquittée.
    this.alarmTimer = window.setTimeout(() => void this.alarm(), bar * 4 * 1000)
  }

  stopAlarm() {
    if (this.alarmTimer) {
      clearTimeout(this.alarmTimer)
      this.alarmTimer = null
    }
    for (const node of this.alarmNodes) {
      try {
        node.stop()
      } catch {
        /* déjà arrêté */
      }
    }
    this.alarmNodes = []
    try {
      this.alarmFile?.stop()
    } catch {
      /* déjà arrêté */
    }
    this.alarmFile = null
    try {
      this.alarmBus?.disconnect()
    } catch {
      /* ignore */
    }
    this.alarmBus = null
  }

  /**
   * Signalétique discrète du réacteur : montée en puissance au démarrage,
   * double note d'acquiescement, alerte basse. Passe par la même chaîne DSP
   * que la voix pour rester dans le même univers sonore.
   */
  chime(kind: "boot" | "ack" | "alert" | "wake" | "sleep") {
    void this.ensure().then((ctx) => {
      const dest = this.input
      if (!dest) return

      const t0 = ctx.currentTime + 0.02
      const bus = ctx.createGain()
      bus.gain.value = kind === "boot" ? 0.14 : kind === "ack" || kind === "sleep" ? 0.075 : kind === "wake" ? 0.12 : 0.11
      bus.connect(dest)

      const tone = (
        freq: number,
        at: number,
        dur: number,
        level: number,
        type: OscillatorType = "sine"
      ) => {
        const osc = ctx.createOscillator()
        osc.type = type
        osc.frequency.setValueAtTime(freq, t0 + at)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.0001, t0 + at)
        gain.gain.exponentialRampToValueAtTime(level, t0 + at + 0.025)
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur)
        osc.connect(gain)
        gain.connect(bus)
        osc.start(t0 + at)
        osc.stop(t0 + at + dur + 0.05)
      }

      if (kind === "boot") {
        tone(174.61, 0, 2.4, 0.30)
        tone(261.63, 0.14, 2.1, 0.20)
        tone(523.25, 0.4, 1.5, 0.10, "triangle")
        tone(1046.5, 0.66, 0.85, 0.05)

        const sweep = ctx.createOscillator()
        sweep.type = "sine"
        sweep.frequency.setValueAtTime(110, t0)
        sweep.frequency.exponentialRampToValueAtTime(440, t0 + 1.15)
        const sg = ctx.createGain()
        sg.gain.setValueAtTime(0.0001, t0)
        sg.gain.exponentialRampToValueAtTime(0.12, t0 + 0.18)
        sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.45)
        sweep.connect(sg)
        sg.connect(bus)
        sweep.start(t0)
        sweep.stop(t0 + 1.5)
      } else if (kind === "ack") {
        tone(932, 0, 0.085, 0.30)
        tone(1244.5, 0.1, 0.12, 0.18)
      } else if (kind === "wake") {
        // activation : deux notes montantes + scintillement, façon Siri/JARVIS
        tone(659.25, 0, 0.16, 0.26)
        tone(987.77, 0.09, 0.22, 0.24)
        tone(1318.5, 0.17, 0.32, 0.12, "triangle")
      } else if (kind === "sleep") {
        tone(987.77, 0, 0.12, 0.16)
        tone(659.25, 0.08, 0.18, 0.12)
      } else {
        tone(146.83, 0, 0.22, 0.34, "triangle")
        tone(110, 0.24, 0.34, 0.26, "triangle")
      }

      window.setTimeout(() => bus.disconnect(), 3200)
    })
  }

  stop() {
    this.queue = []
    try {
      this.current?.stop()
    } catch {
      /* ignore */
    }
    this.current = null
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
    this.onSpeaking(false)
  }

  getLevel(): number {
    if (!this.analyser) return 0
    const target = this.read(this.analyser, 4.5)
    this.smoothed += (target - this.smoothed) * 0.25
    return this.smoothed
  }

  async startMic() {
    const ctx = await this.ensure()
    if (this.micStream) return
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    this.micStream = stream
    this.micAnalyser = analyser
  }

  stopMic() {
    this.micStream?.getTracks().forEach((track) => track.stop())
    this.micStream = null
    this.micAnalyser = null
    this.micSmoothed = 0
  }

  getMicLevel(): number {
    if (!this.micAnalyser) return 0
    const target = this.read(this.micAnalyser, 5)
    this.micSmoothed += (target - this.micSmoothed) * 0.3
    return this.micSmoothed
  }

  private async pump() {
    if (this.playing) return
    this.playing = true

    while (this.queue.length) {
      const next = this.queue.shift()!
      try {
        await this.play(next)
      } catch (error) {
        console.warn("[jarvis] lecture:", error)
      }
    }

    this.playing = false
    this.onSpeaking(false)
  }

  private async play(text: string) {
    const ctx = await this.ensure()
    const settings = this.settings ?? (await this.reloadVoice())
    this.applyProfile(settings)
    const encoded = await window.jarvis.tts(text)

    if (!encoded) {
      await this.fallback(text)
      return
    }

    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)

    const buffer = await ctx.decodeAudioData(bytes.buffer.slice(0))
    const source = ctx.createBufferSource()
    source.buffer = buffer

    /*
     * Profondeur : on abaisse légèrement la vitesse de lecture, ce qui abaisse
     * le pitch ET les formants - exactement ce que fait une voix plus large.
     * Le débit reste celui d'un majordome : lent, jamais traînant.
     */
    const depth = Math.min(1.02, Math.max(0.88, settings?.depth ?? 0.955))
    source.playbackRate.value = depth
    source.connect(this.input!)

    this.onSpeaking(true)
    this.current = source

    await new Promise<void>((resolve) => {
      source.onended = () => resolve()
      source.start()
    })

    this.current = null
  }

  private fallback(text: string): Promise<void> {
    return new Promise((resolve) => {
      if (typeof speechSynthesis === "undefined") return resolve()

      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = "fr-FR"
      utterance.rate = 0.93
      utterance.pitch = 0.8
      utterance.volume = 1

      const voice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("fr"))
      if (voice) utterance.voice = voice

      this.onSpeaking(true)
      utterance.onend = () => resolve()
      utterance.onerror = () => resolve()
      speechSynthesis.speak(utterance)
    })
  }
}
