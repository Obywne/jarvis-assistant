import { useEffect, useState } from "react"
import { createPortal } from "react-dom"

/**
 * Sequence de demarrage holographique : anneaux qui se tracent, lignes de
 * diagnostic, puis fondu. Une seule fois par lancement, sans bloquer les clics.
 */
const LINES = [
  "INITIALISATION DU NOYAU J.A.R.V.I.S.",
  "CALIBRAGE DES CAPTEURS ........ OK",
  "LIAISON SECURISEE TAILSCALE ... OK",
  "MODULES HOLOGRAPHIQUES ........ OK",
  "SYSTEMES EN LIGNE"
]

const DURATION = 4200

export function BootSequence() {
  const [visible, setVisible] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches)

  useEffect(() => {
    if (!visible) return
    const id = setTimeout(() => setVisible(false), DURATION)
    return () => clearTimeout(id)
  }, [visible])

  if (!visible) return null

  // Rendu directement dans <body> : aucun parent ne peut decaler la position fixe.
  return createPortal(
    <div className="boot" aria-hidden>
      <svg viewBox="0 0 400 400" className="boot-rings">
        <circle cx="200" cy="200" r="150" className="boot-ring boot-ring-1" pathLength={1} />
        <circle cx="200" cy="200" r="120" className="boot-ring boot-ring-2" pathLength={1} />
        <circle cx="200" cy="200" r="92" className="boot-ring boot-ring-3" pathLength={1} />
        <circle cx="200" cy="200" r="34" className="boot-core" />
      </svg>
      <div className="boot-lines">
        {LINES.map((line, i) => (
          <span key={line} style={{ animationDelay: `${0.35 + i * 0.5}s` }}>
            {line}
          </span>
        ))}
      </div>
    </div>,
    document.body
  )
}
