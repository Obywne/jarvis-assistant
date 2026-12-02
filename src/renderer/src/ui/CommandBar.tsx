import { useEffect, useRef, useState } from "react"

export function CommandBar({
  onSend,
  onMicDown,
  onMicUp,
  busy,
  voiceState,
  onToggleVoice,
  onOpenVoice
}: {
  onSend: (text: string) => void
  onMicDown: () => void
  onMicUp: () => void
  busy: boolean
  voiceState: "ready" | "off" | "error"
  onToggleVoice: () => void
  onOpenVoice: () => void
}) {
  const [value, setValue] = useState("")
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])

  const submit = () => {
    const text = value.trim()
    if (!text) return
    setValue("")
    onSend(text)
  }

  return (
    <footer className="commandbar">
      <div className="command-shell" data-busy={busy}>
        <span className="command-prefix">⌘</span>

        <input
          ref={input}
          className="command-input"
          value={value}
          placeholder="Parle à JARVIS…"
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit()
            if (event.key === "Escape") void window.jarvis.hide()
          }}
        />

        <button
          className="voice-open"
          title="Calibrer la voix de JARVIS"
          onClick={onOpenVoice}
        >
          VOIX
        </button>

        <button
          className="wake"
          data-active={voiceState !== "off"}
          data-state={voiceState}
          title={
            voiceState === "off"
              ? "Activer l'écoute « Jarvis »"
              : voiceState === "error"
                ? "Micro indisponible - cliquer pour réessayer"
                : "Écoute permanente - dis « Jarvis »"
          }
          onClick={onToggleVoice}
        >
          J
        </button>

        <button
          className="mic"
          title="Maintenir pour parler"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            onMicDown()
          }}
          onPointerUp={onMicUp}
          onPointerCancel={onMicUp}
        >
          ◉
        </button>

        <button className="send" onClick={submit} title="Envoyer">
          ⏎
        </button>
      </div>

      <div className="hints">
        <span>
          <b>« JARVIS … »</b> commande vocale
        </span>
        <span>
          <b>ALT + ESPACE</b> arrêt d'urgence
        </span>
        <span>
          <b>CTRL + SHIFT + J</b> masquer / afficher
        </span>
      </div>
    </footer>
  )
}
