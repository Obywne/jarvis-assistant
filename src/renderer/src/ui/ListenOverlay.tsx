import { useEffect, useRef } from "react"

/**
 * Overlay d'activation « à la Siri » : quand on dit « Jarvis », un anneau
 * holographique s'ouvre au centre, réagit au micro en direct et affiche
 * le temps d'écoute restant. Puis il montre la commande comprise.
 */
export function ListenOverlay({
  phase,
  heard,
  timeoutMs,
  wakeId,
  getLevel
}: {
  phase: "hidden" | "listening" | "transcribing" | "heard"
  heard: string
  timeoutMs: number
  wakeId: number
  getLevel: () => number
}) {
  const ring = useRef<HTMLDivElement>(null)

  // Le niveau micro anime l'anneau directement (pas de re-render React).
  useEffect(() => {
    if (phase === "hidden") return
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      const level = Math.min(1, getLevel() * 1.6)
      ring.current?.style.setProperty("--lvl", level.toFixed(3))
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [phase, getLevel])

  if (phase === "hidden") return null

  return (
    <div className="listen" data-phase={phase} aria-live="polite">
      <div className="listen-ring" ref={ring}>
        <span className="listen-arc listen-arc-a" />
        <span className="listen-arc listen-arc-b" />
        <span className="listen-core" />
        <div className="listen-bars" aria-hidden>
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} style={{ ["--i" as any]: i }} />
          ))}
        </div>
      </div>
      <div className="listen-text">
        {phase === "listening" ? (
          <>
            <span className="listen-title">JE VOUS ÉCOUTE, MONSIEUR</span>
            <span className="listen-sub">Parlez maintenant…</span>
          </>
        ) : phase === "transcribing" ? (
          <>
            <span className="listen-title">ANALYSE VOCALE</span>
            <span className="listen-sub">Transcription…</span>
          </>
        ) : (
          <>
            <span className="listen-title">COMMANDE REÇUE</span>
            <span className="listen-heard">« {heard} »</span>
          </>
        )}
      </div>
      {phase === "listening" && (
        <div className="listen-timer">
          <span key={wakeId} style={{ animationDuration: `${timeoutMs}ms` }} />
        </div>
      )}
    </div>
  )
}
