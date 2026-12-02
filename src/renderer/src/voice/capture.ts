/**
 * Capture micro continue à 16 kHz (format natif de Whisper) avec :
 *  - un tampon circulaire de pré-écoute (le début de phrase n'est jamais perdu),
 *  - réduction de bruit + gain automatique de Chromium (micro intégré faible),
 *  - détection de fin de phrase par énergie avec plancher de bruit adaptatif.
 */
const RATE = 16000
const CHUNK = 1024 // 64 ms
const PREROLL_S = 1.5

type Recording = {
  chunks: Float32Array[]
  speech: boolean
  silentMs: number
  elapsedMs: number
  resolve: (wav: ArrayBuffer | null) => void
  maxMs: number
  waitMs: number
  silenceMs: number
}

export class VoiceCapture {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: ScriptProcessorNode | null = null
  private ring: Float32Array[] = []
  private noise = 0.004
  private level = 0
  private rec: Recording | null = null

  async start() {
    if (this.ctx) return
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
    })
    this.ctx = new AudioContext({ sampleRate: RATE })
    const source = this.ctx.createMediaStreamSource(this.stream)
    this.node = this.ctx.createScriptProcessor(CHUNK, 1, 1)
    this.node.onaudioprocess = (e) => this.onChunk(new Float32Array(e.inputBuffer.getChannelData(0)))
    source.connect(this.node)
    // Un ScriptProcessor doit être relié à la sortie pour tourner (gain nul : silence).
    const mute = this.ctx.createGain()
    mute.gain.value = 0
    this.node.connect(mute)
    mute.connect(this.ctx.destination)
  }

  stop() {
    this.rec?.resolve(null)
    this.rec = null
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null
    this.node = null
    this.stream = null
  }

  getLevel() {
    return this.rec ? Math.min(1, this.level * 9) : 0
  }

  get recording() {
    return this.rec !== null
  }

  /** Enregistre une commande : pré-écoute + jusqu'à la fin de phrase. */
  record({ maxMs = 12000, waitMs = 6000, silenceMs = 620 } = {}): Promise<ArrayBuffer | null> {
    this.rec?.resolve(null)
    return new Promise((resolve) => {
      if (!this.ctx) return resolve(null)
      // La pré-écoute contient souvent la fin de « Jarvis » + le début de la commande.
      const preroll = this.ring.slice()
      const recentSpeech = preroll.slice(-8).some((c) => rms(c) > this.threshold())
      this.rec = {
        chunks: preroll,
        speech: recentSpeech,
        silentMs: 0,
        elapsedMs: 0,
        resolve,
        maxMs,
        waitMs,
        silenceMs
      }
    })
  }

  cancel() {
    this.rec?.resolve(null)
    this.rec = null
  }

  private threshold() {
    return Math.max(0.01, this.noise * 3.2)
  }

  private onChunk(chunk: Float32Array) {
    const value = rms(chunk)
    this.level += (value - this.level) * 0.5

    // Plancher de bruit : descend vite, remonte lentement.
    this.noise = value < this.noise ? this.noise * 0.9 + value * 0.1 : this.noise * 0.998 + value * 0.002

    this.ring.push(chunk)
    const keep = Math.ceil((PREROLL_S * RATE) / CHUNK)
    if (this.ring.length > keep) this.ring.splice(0, this.ring.length - keep)

    const rec = this.rec
    if (!rec) return
    const ms = (CHUNK / RATE) * 1000
    rec.chunks.push(chunk)
    rec.elapsedMs += ms

    if (value > this.threshold()) {
      rec.speech = true
      rec.silentMs = 0
    } else if (rec.speech) {
      rec.silentMs += ms
    }

    const done =
      (rec.speech && rec.silentMs >= rec.silenceMs) ||
      rec.elapsedMs >= rec.maxMs ||
      (!rec.speech && rec.elapsedMs >= rec.waitMs)

    if (done) {
      this.rec = null
      rec.resolve(rec.speech ? toWav(rec.chunks) : null)
    }
  }
}

function rms(chunk: Float32Array) {
  let sum = 0
  for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i]
  return Math.sqrt(sum / chunk.length)
}

function toWav(chunks: Float32Array[]): ArrayBuffer {
  const length = chunks.reduce((n, c) => n + c.length, 0)
  // Normalisation douce : le micro intégré enregistre bas.
  let peak = 0
  for (const c of chunks) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]))
  const gain = peak > 0 ? Math.min(8, 0.9 / peak) : 1

  const buffer = new ArrayBuffer(44 + length * 2)
  const view = new DataView(buffer)
  const str = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)))
  str(0, "RIFF")
  view.setUint32(4, 36 + length * 2, true)
  str(8, "WAVE")
  str(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  str(36, "data")
  view.setUint32(40, length * 2, true)
  let o = 44
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i] * gain))
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
  }
  return buffer
}
