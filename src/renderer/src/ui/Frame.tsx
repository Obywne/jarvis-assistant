import { useEffect, useRef, useState } from "react"
import type { JarvisStatus } from "../../../shared/types"

/**
 * Habillage HUD holographique : réticule concentrique au centre, équerres
 * d'angle, rails de télémétrie latéraux.
 *
 * Contrainte : ce PC n'a que 2 cœurs et un GPU intégré. Tout ce qui bouge ici
 * n'anime que `transform` / `opacity` (composé par le GPU, aucun recalcul de
 * mise en page) et les valeurs chiffrées ne changent qu'une fois par seconde.
 */

const TICKS = Array.from({ length: 72 }, (_, i) => i)
const SEGMENTS = Array.from({ length: 16 }, (_, i) => i)
const BARS = Array.from({ length: 16 }, (_, i) => i)

/** Arc SVG en pourcentage de cercle, utilisé pour les jauges. */
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (t: number) => {
    const a = (t * 360 - 90) * (Math.PI / 180)
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`
  }
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${p(to)}`
}

export function Frame({
  status,
  metrics,
  level
}: {
  status: JarvisStatus
  metrics: { cpu: number; mem: number }
  level: () => number
}) {
  const [tick, setTick] = useState(0)
  const wave = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 3000)
    return () => clearInterval(id)
  }, [])

  // Le niveau sonore pilote l'échelle du réticule sans repasser par React.
  useEffect(() => {
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      const l = level()
      wave.current?.style.setProperty("transform", `scale(${(1 + l * 0.08).toFixed(4)})`)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [level])

  const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0")

  return (
    <>
      <div className="frame" aria-hidden>
        <span className="frame-corner frame-tl" />
        <span className="frame-corner frame-tr" />
        <span className="frame-corner frame-bl" />
        <span className="frame-corner frame-br" />
      </div>

      {/*
        Réticule central. Chaque anneau mobile est un <svg> séparé tourné par
        CSS : Chromium le rastérise une fois puis le fait pivoter sur le GPU.
        Des <g> animés à l'intérieur d'un seul SVG obligeraient à redessiner
        tous les tracés à chaque image (mesuré : +35 % de processeur).
      */}
      <div className="reticle" data-status={status} aria-hidden>
        <div className="reticle-box" ref={wave}>
          <svg viewBox="0 0 400 400" className="reticle-layer">
            <g className="r-ticks">
              {TICKS.map((i) => (
                <line
                  key={i}
                  x1="200"
                  y1="24"
                  x2="200"
                  y2={i % 6 === 0 ? 38 : 31}
                  transform={`rotate(${i * 5} 200 200)`}
                  opacity={i % 6 === 0 ? 0.75 : 0.3}
                />
              ))}
            </g>
            <g className="r-cross">
              <line x1="200" y1="58" x2="200" y2="78" />
              <line x1="200" y1="322" x2="200" y2="342" />
              <line x1="58" y1="200" x2="78" y2="200" />
              <line x1="322" y1="200" x2="342" y2="200" />
              <circle cx="200" cy="200" r="88" className="r-thin" />
            </g>
            <g className="r-gauge">
              <path className="r-gauge-bg" d={arc(200, 200, 114, 0.56, 0.94)} />
              <path className="r-gauge-fill" d={arc(200, 200, 114, 0.56, 0.56 + 0.38 * metrics.cpu)} />
              <path className="r-gauge-bg" d={arc(200, 200, 106, 0.06, 0.44)} />
              <path className="r-gauge-fill" d={arc(200, 200, 106, 0.06, 0.06 + 0.38 * metrics.mem)} />
            </g>
          </svg>

          <svg viewBox="0 0 400 400" className="reticle-layer r-spin-a">
            {SEGMENTS.map((i) => (
              <path key={i} d={arc(200, 200, 158, i / 16 + 0.012, (i + 1) / 16 - 0.012)} />
            ))}
          </svg>

          <svg viewBox="0 0 400 400" className="reticle-layer r-spin-b">
            <path d={arc(200, 200, 134, 0.02, 0.23)} />
            <path d={arc(200, 200, 134, 0.27, 0.48)} />
            <path d={arc(200, 200, 134, 0.52, 0.73)} />
            <path d={arc(200, 200, 134, 0.77, 0.98)} />
          </svg>
        </div>
      </div>

      {/* rails de télémétrie */}
      <div className="rail rail-left" aria-hidden>
        <div className="rail-block">
          <span className="rail-key">DIAGNOSTIC</span>
          <span className="rail-val">{status === "error" ? "DÉFAUT" : "NOMINAL"}</span>
        </div>
        {/*
          Spectre : animé entièrement en CSS, avec un décalage par barre.
          Piloté depuis React il était redessiné en permanence (23 % de
          processeur à lui seul sur cette machine).
        */}
        <div className="rail-bars">
          {BARS.map((i) => (
            <i key={i} style={{ ["--i" as string]: i } as React.CSSProperties} />
          ))}
        </div>
        <div className="rail-block">
          <span className="rail-key">PROCESSEUR</span>
          <span className="rail-val">{Math.round(metrics.cpu * 100)} %</span>
        </div>
        <div className="rail-block">
          <span className="rail-key">MÉMOIRE</span>
          <span className="rail-val">{Math.round(metrics.mem * 100)} %</span>
        </div>
        <div className="rail-block">
          <span className="rail-key">LIAISON</span>
          <span className="rail-val">ACTIVE</span>
        </div>
      </div>

      <div className="rail rail-right" aria-hidden>
        <div className="rail-dial">
          <svg viewBox="0 0 80 80">
            <circle cx="40" cy="40" r="32" className="r-thin" />
            <path className="r-gauge-fill" d={arc(40, 40, 32, 0, metrics.cpu)} />
            <circle cx="40" cy="40" r="22" className="r-thin" opacity="0.4" />
            <g className="r-spin-a">
              <path d={arc(40, 40, 22, 0, 0.18)} />
              <path d={arc(40, 40, 22, 0.5, 0.68)} />
            </g>
          </svg>
          <span className="rail-key">CHARGE</span>
        </div>
        <div className="rail-stack">
          {/* Voyants au reflet de l'état réel, sans clignotement décoratif :
              une transition de couleur par seconde repeignait sans arrêt. */}
          {[
            ["ARC", true],
            ["SYS", status !== "error"],
            ["NET", true],
            ["VOX", status === "listening" || status === "speaking"],
            ["SEC", true]
          ].map(([k, on]) => (
            <span key={String(k)} className="rail-chip" data-on={on ? "1" : undefined}>
              {k}
            </span>
          ))}
        </div>
      </div>
    </>
  )
}
