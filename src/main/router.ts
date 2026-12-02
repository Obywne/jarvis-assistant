import type { JarvisEvent } from "../shared/types"
import type { Heard } from "./voice"

// « Jarvis » + les transcriptions approximatives fréquentes de la dictée FR.
const WAKE = /\b(?:jarvis+e?|djarvis|jarvi|j'?arvis|charvis|jar vis)\b/i
const STRIP = /^[\s,.;:!?«»"'’()-]+/

/**
 * Après « Jarvis » seul, c'est l'interface qui enregistre la commande en entier
 * (pré-écoute + fin de phrase) puis la renvoie via external(). Ce délai n'est
 * qu'un filet de sécurité si l'interface ne répond pas.
 */
const LISTEN_MS = 10000

/** Delai maximal entre « Jarvis » et l'arrivee de la commande retranscrite. */
const EXTERNAL_GRACE_MS = 45_000

/** Nettoie la ponctuation laissée après le mot d'éveil. */
function afterWake(text: string, match: RegExpMatchArray): string {
  return text.slice((match.index ?? 0) + match[0].length).replace(STRIP, "").trim()
}

/**
 * Décide quoi faire des phrases entendues :
 *  - « Jarvis, ouvre Chrome » → exécute la fin de phrase
 *  - « Jarvis » seul → JARVIS s'active (écran + son) et écoute la phrase suivante
 *  - « Jarvis » pendant qu'il parle → il se tait et écoute
 *  - appui sur le micro → la prochaine phrase est exécutée sans mot d'éveil
 *  - le reste (conversations, télé, bruit) est ignoré
 */
export class VoiceRouter {
  private enabled = true
  private busy = false
  private speaking = false
  private awaitingUntil = 0
  /** Instant du dernier « Jarvis » encore sans commande associee. */
  private wokeAt = 0
  private awaitTimer: NodeJS.Timeout | null = null
  private pttUntil = 0

  constructor(
    private readonly send: (text: string) => void,
    private readonly emit: (event: JarvisEvent) => void,
    private readonly hush: () => void
  ) {}

  setEnabled(value: boolean) {
    this.enabled = value
    if (!value) this.sleep()
  }

  setBusy(value: boolean) {
    this.busy = value
    if (value) this.sleep()
  }

  setSpeaking(value: boolean) {
    this.speaking = value
  }

  setPushToTalk(down: boolean) {
    this.pttUntil = down ? Date.now() + 20_000 : 0
  }

  /** Activation sûre par la grammaire dédiée : inutile d'attendre Whisper. */
  isSureWake(h: Heard): boolean {
    return h.grammar === "wake" && h.confidence >= 0.5
  }

  /**
   * Faut-il retranscrire cette phrase avec Whisper ? Si oui, on prolonge la
   * fenêtre d'écoute pour que la commande ne soit pas perdue pendant le calcul.
   */
  wants(h: Heard): boolean {
    if (!this.enabled) return false
    if ((h.duration ?? 0) > 15) return false
    const wakeGrammar = h.grammar === "wake" || h.grammar === "wakecmd"
    if (this.speaking) return wakeGrammar
    if (this.busy) return false
    return true
  }

  /** Commande enregistrée et retranscrite par l'interface après l'activation. */
  external(text: string) {
    const clean = text.trim()
    // La retranscription peut depasser la fenetre d'ecoute quand le PC est
    // charge : la commande reste valable tant qu'elle suit un « Jarvis » recent.
    if (!clean || !this.wokeAt || Date.now() - this.wokeAt > EXTERNAL_GRACE_MS) {
      this.sleep()
      return
    }
    this.accept(clean, 1, clean)
  }

  private wake() {
    this.wokeAt = Date.now()
    this.awaitingUntil = Date.now() + LISTEN_MS
    if (this.awaitTimer) clearTimeout(this.awaitTimer)
    this.awaitTimer = setTimeout(() => this.sleep(), LISTEN_MS)
    this.emit({ type: "wake", active: true, timeoutMs: LISTEN_MS })
  }

  private sleep() {
    if (this.awaitTimer) {
      clearTimeout(this.awaitTimer)
      this.awaitTimer = null
    }
    if (this.awaitingUntil === 0) return
    this.awaitingUntil = 0
    this.emit({ type: "wake", active: false })
  }

  handle({ text, confidence, grammar }: Heard) {
    if (!this.enabled) return

    const match = text.match(WAKE)
    // Whisper / grammaire dédiée = fiable ; dictée Windows brute = confiance minimale.
    const woke =
      Boolean(match) &&
      (grammar === "whisper" || grammar === "wake" || grammar === "wakecmd" || confidence >= 0.2)

    // Pendant qu'il parle : seul « Jarvis » est écouté, et il le coupe.
    if (this.speaking) {
      if (!woke || !match) return
      this.hush()
      this.speaking = false
      const command = afterWake(text, match)
      if (command.length >= 2) this.accept(text, confidence, command)
      else this.wake()
      return
    }

    if (this.busy) return

    const ptt = Date.now() < this.pttUntil
    const awaiting = Date.now() < this.awaitingUntil

    if (woke && match) {
      const command = afterWake(text, match)
      if (command.length >= 2) this.accept(text, confidence, command)
      else this.wake()
      return
    }

    if (ptt) {
      this.pttUntil = 0
      this.accept(text, confidence, text.replace(WAKE, "").replace(STRIP, "").trim())
      return
    }

    // Secours : si l'enregistrement de l'interface n'a rien donné, une phrase
    // retranscrite par Whisper pendant la fenêtre d'écoute fait l'affaire.
    if (awaiting && grammar === "whisper") {
      this.accept(text, confidence, text)
    }
  }

  private accept(heard: string, confidence: number, command: string) {
    const clean = command.trim()
    if (clean.length < 2) return
    this.wokeAt = 0
    this.sleep()
    this.emit({ type: "heard", text: clean, confidence, accepted: true })
    this.send(clean)
  }
}
