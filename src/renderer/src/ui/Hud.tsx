import { useEffect, useState } from "react"
import type { JarvisStatus } from "../../../shared/types"

const LABELS: Record<JarvisStatus, string> = {
  boot: "INITIALISATION",
  idle: "EN VEILLE",
  listening: "À L'ÉCOUTE",
  thinking: "ANALYSE",
  speaking: "RÉPONSE",
  error: "ERREUR"
}

export function Hud({
  status,
  model,
  metrics,
  voice
}: {
  status: JarvisStatus
  model: string
  metrics: { cpu: number; mem: number }
  voice: "ready" | "off" | "error"
}) {
  const [clock, setClock] = useState(() => new Date())

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const percent = (value: number) => `${Math.round(value * 100)}%`

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-dot" data-status={status} />
        <span className="brand-mark">J.A.R.V.I.S.</span>
      </div>

      <div className="status" data-status={status}>
        <span className="status-label">{LABELS[status]}</span>
        {status === "idle" && voice === "ready" && (
          <span className="status-hint">dites « Jarvis »</span>
        )}
      </div>

      <div className="readouts">
        <div className="readout">
          <span className="readout-key">MODÈLE</span>
          <span className="readout-value">{model}</span>
        </div>
        <div className="readout">
          <span className="readout-key">MIC</span>
          <span className="readout-value" data-voice={voice}>
            {voice === "ready" ? "ACTIF" : voice === "error" ? "INDISPO" : "OFF"}
          </span>
        </div>
        <div className="readout">
          <span className="readout-key">CPU</span>
          <span className="readout-value">{percent(metrics.cpu)}</span>
        </div>
        <div className="readout">
          <span className="readout-key">RAM</span>
          <span className="readout-value">{percent(metrics.mem)}</span>
        </div>
        <div className="readout">
          <span className="readout-key">HEURE</span>
          <span className="readout-value">
            {clock.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        </div>
      </div>
    </header>
  )
}
