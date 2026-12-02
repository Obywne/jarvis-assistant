import { useEffect, useState } from "react"

const percent = (value: number) => `${Math.round(value * 100)}%`

function Bar({ label, value, detail }: { label: string; value: number; detail: string }) {
  const level = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div className="monitor-row">
      <div className="monitor-label">
        <span>{label}</span>
        <span className="monitor-value">{detail}</span>
      </div>
      <div className="monitor-track">
        <div className="monitor-fill" style={{ width: `${level}%` }} />
        <div className="monitor-ticks" aria-hidden />
      </div>
    </div>
  )
}

export function MonitorApp({
  metrics,
  model,
  voice
}: {
  metrics: { cpu: number; mem: number }
  model: string
  voice: "ready" | "off" | "error"
}) {
  const [uptime, setUptime] = useState(0)

  useEffect(() => {
    const started = Date.now()
    const id = setInterval(() => setUptime(Date.now() - started), 1000)
    return () => clearInterval(id)
  }, [])

  const hours = Math.floor(uptime / 3_600_000)
  const minutes = Math.floor((uptime % 3_600_000) / 60_000)
  const seconds = Math.floor((uptime % 60_000) / 1000)

  return (
    <div className="app-monitor">
      <div className="monitor-grid">
        <Bar label="PROCESSEUR" value={metrics.cpu} detail={percent(metrics.cpu)} />
        <Bar label="MÉMOIRE" value={metrics.mem} detail={percent(metrics.mem)} />
      </div>

      <div className="monitor-scope" aria-hidden>
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>

      <div className="monitor-facts">
        <div>
          <span className="monitor-key">UNITÉ CENTRALE</span>
          <span className="monitor-fact">{navigator.hardwareConcurrency || "-"} cœurs logiques</span>
        </div>
        <div>
          <span className="monitor-key">MODÈLE COGNITIF</span>
          <span className="monitor-fact">{model}</span>
        </div>
        <div>
          <span className="monitor-key">MICRO</span>
          <span className="monitor-fact">
            {voice === "ready" ? "OPÉRATIONNEL" : voice === "error" ? "INDISPONIBLE" : "HORS LIGNE"}
          </span>
        </div>
        <div>
          <span className="monitor-key">UPTIME INTERFACE</span>
          <span className="monitor-fact">
            {hours}h {String(minutes).padStart(2, "0")}m {String(seconds).padStart(2, "0")}s
          </span>
        </div>
      </div>
    </div>
  )
}
