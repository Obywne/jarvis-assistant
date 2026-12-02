import { useEffect, useState } from "react"
import type { JarvisStatus } from "../../../shared/types"

/**
 * Calque holographique. Regle de la refonte : rien de decoratif. Le journal
 * affiche les vrais evenements, la colonne de droite l'etat reel du systeme,
 * le radar l'etat de la sentinelle. Au repos, tout est immobile.
 *
 * Meme contrainte que le reste du HUD (2 coeurs, GPU integre) : chaque element
 * anime est un calque a part qui ne bouge que par `transform` / `opacity`,
 * rasterise une fois puis compose par le GPU. Aucun recalcul de mise en page,
 * aucune boucle JavaScript : tout est en CSS.
 */

const DEG_TICKS = Array.from({ length: 120 }, (_, i) => i)
const LABELS = Array.from({ length: 12 }, (_, i) => i * 30)
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (t: number) => {
    const a = (t * 360 - 90) * (Math.PI / 180)
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`
  }
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${p(to)}`
}

const STATE_LABEL: Record<string, string> = { idle: "REPOS", thinking: "ANALYSE EN COURS", speaking: "REPONSE", listening: "ECOUTE", error: "ERREUR", boot: "DEMARRAGE" }
const stamp = () => new Date().toLocaleTimeString("fr-FR")
const short = (text: string, max = 22) => (text.length > max ? text.slice(0, max - 1) + "…" : text).toUpperCase()

type Line = { at: string; text: string }

export function HoloLayer({ status, metrics, model }: { status: JarvisStatus; metrics: { cpu: number; mem: number }; model: string }) {
  const [lines, setLines] = useState<Line[]>([{ at: stamp(), text: "SYSTEME EN LIGNE" }])
  const [sentinel, setSentinel] = useState(false)

  // Journal : uniquement des evenements reels, les 8 derniers.
  useEffect(() => {
    const push = (text: string) => setLines((prev) => [...prev.slice(-7), { at: stamp(), text }])
    return window.jarvis.onEvent((event) => {
      if (event.type === "state") push(STATE_LABEL[event.status] ?? event.status.toUpperCase())
      else if (event.type === "wake" && event.active) push("MOT D'ACTIVATION")
      else if (event.type === "user") push("ORDRE : " + short(event.text, 16))
      else if (event.type === "tool_start") push("OUTIL " + short(event.name, 16))
      else if (event.type === "notice") push(short(event.message))
      else if (event.type === "alarm_alert") push("ALARME " + short(event.label, 14))
      else if (event.type === "forge" && (event.job.status === "done" || event.job.status === "error")) push(event.job.status === "done" ? "CREATION TERMINEE" : "ATELIER : ECHEC")
      else if (event.type === "sentinel") {
        setSentinel(event.active)
        push(event.active ? "SENTINELLE ARMEE" : "SENTINELLE EN VEILLE")
      }
    })
  }, [])

  const brain = (model.split("/").pop() ?? "").split(" ")[0].toUpperCase() || "?"
  const system = [
    "ETAT " + (STATE_LABEL[status] ?? status.toUpperCase()),
    "CERVEAU " + short(brain, 14),
    "CPU " + String(Math.round(metrics.cpu * 100)).padStart(3, "0") + " %",
    "MEM " + String(Math.round(metrics.mem * 100)).padStart(3, "0") + " %",
    "SENTINELLE " + (sentinel ? "ARMEE" : "VEILLE")
  ]

  return (
    <div className="holo" data-status={status} aria-hidden>
      {/* Anneaux autour du reacteur */}
      <div className="holo-center">
        <div className="holo-box">
          <svg viewBox="0 0 600 600" className="holo-ring holo-ring-deg">
            {DEG_TICKS.map((i) => (
              <line
                key={i}
                x1="300"
                y1="14"
                x2="300"
                y2={i % 10 === 0 ? 30 : i % 5 === 0 ? 24 : 19}
                transform={`rotate(${i * 3} 300 300)`}
                opacity={i % 10 === 0 ? 0.8 : 0.35}
              />
            ))}
            {LABELS.map((deg) => (
              <text key={deg} x="300" y="46" transform={`rotate(${deg} 300 300)`} className="holo-deg">
                {String(deg).padStart(3, "0")}
              </text>
            ))}
          </svg>

          {/* Pointilles et arcs dores : un seul calque tournant. */}
          <svg viewBox="0 0 600 600" className="holo-ring holo-ring-spin">
            <circle cx="300" cy="300" r="250" className="holo-dash" />
            <g className="holo-gold">
              <path d={arc(300, 300, 236, 0.03, 0.14)} />
              <path d={arc(300, 300, 236, 0.36, 0.41)} />
              <path d={arc(300, 300, 236, 0.53, 0.64)} />
              <path d={arc(300, 300, 236, 0.86, 0.91)} />
            </g>
          </svg>

          {/* Satellites : de petits elements qui tournent autour du centre. */}
          <span className="holo-sat holo-sat-a" />
          <span className="holo-sat holo-sat-b" />
          <span className="holo-sat holo-sat-c" />

          {/* Balayage radar et ondes de parole */}
          <div className="holo-sweep">
            <svg viewBox="0 0 100 100">
              <defs>
                <linearGradient id="holo-sweep-fill" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#35e8ff" stopOpacity="0" />
                  <stop offset="1" stopColor="#35e8ff" stopOpacity="0.32" />
                </linearGradient>
              </defs>
              {/* Secteur de 60 degres entre les rayons 15 et 35. */}
              <path d="M 50 15 A 35 35 0 0 1 80.31 32.5 L 62.99 42.5 A 15 15 0 0 0 50 35 Z" fill="url(#holo-sweep-fill)" />
              <line x1="50" y1="15" x2="50" y2="35" stroke="#35e8ff" strokeWidth="0.4" opacity="0.8" />
            </svg>
          </div>
          <span className="holo-pulse" />
          <span className="holo-pulse" />
          <span className="holo-pulse" />

          {/* Equerres de visee */}
          <span className="holo-target holo-target-tl" />
          <span className="holo-target holo-target-tr" />
          <span className="holo-target holo-target-bl" />
          <span className="holo-target holo-target-br" />
        </div>
      </div>

      {/* Journal des evenements reels (a gauche) et etat du systeme (a droite) */}
      <div className="holo-data holo-data-left holo-log">
        {lines.map((line, k) => (
          <span key={line.at + k}>
            <b>{line.at}</b> {line.text}
          </span>
        ))}
      </div>
      <div className="holo-data holo-data-right holo-sys">
        {system.map((line) => (
          <span key={line.split(" ")[0]}>{line}</span>
        ))}
      </div>

      {/* Radar de la sentinelle : ne balaie que lorsqu'elle est armee */}
      <div className="holo-radar" data-armed={sentinel ? "1" : undefined}>
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" />
          <circle cx="50" cy="50" r="30" opacity="0.5" />
          <circle cx="50" cy="50" r="14" opacity="0.35" />
          <line x1="50" y1="4" x2="50" y2="96" opacity="0.3" />
          <line x1="4" y1="50" x2="96" y2="50" opacity="0.3" />
        </svg>
        {sentinel && <div className="holo-radar-sweep" />}
        <span className="holo-radar-label">{sentinel ? "SENTINELLE ARMEE" : "SENTINELLE EN VEILLE"}</span>
      </div>
    </div>
  )
}
