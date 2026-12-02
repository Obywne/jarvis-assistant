import { useEffect, useRef, useState } from "react"

/**
 * Alerte d'alarme : prend tout l'écran, pulse, et attend un acquittement.
 * Entrée clavier acceptée (Échap ou Entrée) pour couper sans viser le bouton.
 *
 * Faute de réponse, elle se coupe d'elle-même au bout de cinq minutes : une
 * alarme qui sonne dans une pièce vide ne sert plus à rien. Le compte à
 * rebours est affiché pour que l'arrêt ne paraisse pas accidentel.
 */
const AUTO_DISMISS_MS = 5 * 60 * 1000

export function AlarmAlert({
  label,
  at,
  onDismiss
}: {
  label: string
  at: number
  /** `auto` vaut vrai quand le délai a expiré sans intervention. */
  onDismiss: (auto: boolean) => void
}) {
  const [left, setLeft] = useState(AUTO_DISMISS_MS)

  // Le parent recrée la fonction d'acquittement à chaque rendu : la garder
  // dans une référence évite de relancer le compte à rebours pour rien.
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        dismiss.current(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    // Échéance absolue : un minuteur bridé par Chromium dériverait, l'horloge
    // non. Un battement par seconde suffit, et ne coûte rien en calcul.
    const deadline = Date.now() + AUTO_DISMISS_MS
    const beat = window.setInterval(() => {
      const remaining = deadline - Date.now()
      if (remaining > 0) {
        setLeft(remaining)
        return
      }
      window.clearInterval(beat)
      setLeft(0)
      dismiss.current(true)
    }, 1000)
    return () => window.clearInterval(beat)
  }, [])

  const hour = new Date(at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  const seconds = Math.ceil(left / 1000)
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

  return (
    <div className="alarm" role="alertdialog" aria-label={`Alarme : ${label}`}>
      <div className="alarm-rings" aria-hidden>
        <span />
        <span />
        <span />
      </div>

      <div className="alarm-core">
        <span className="alarm-kicker">ALARME · {hour}</span>
        <h2 className="alarm-label">{label}</h2>
        <button type="button" className="alarm-dismiss" onClick={() => dismiss.current(false)} autoFocus>
          ACQUITTER
        </button>
        <span className="alarm-hint">Échap ou Entrée · arrêt automatique dans {countdown}</span>
        <div className="alarm-auto" aria-hidden>
          <span style={{ width: `${(left / AUTO_DISMISS_MS) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}
