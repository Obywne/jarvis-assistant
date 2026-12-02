import { useLayoutEffect, useRef } from "react"

export type TranscriptItem =
  | { kind: "user"; id: string; text: string; at: number }
  | { kind: "assistant"; id: string; text: string; at: number; done: boolean }

/**
 * Conversation : les derniers messages restent toujours a l'ecran. Chaque
 * nouveau message (et chaque mot d'une reponse en cours) fait defiler vers le
 * bas. Seule exception : si monsieur remonte lui-meme pour relire, le
 * defilement automatique attend 8 s avant de reprendre.
 */
export function Stream({ items }: { items: TranscriptItem[] }) {
  const box = useRef<HTMLDivElement>(null)
  const readingUntil = useRef(0)
  const last = items[items.length - 1]
  const signature = `${items.length}:${last?.id ?? ""}:${last?.text.length ?? 0}`

  useLayoutEffect(() => {
    const el = box.current
    if (!el || Date.now() < readingUntil.current) return
    el.scrollTop = el.scrollHeight
  }, [signature])

  // Molette ou glisser vers le haut : monsieur relit, on le laisse faire un moment.
  const onWheel = (event: React.WheelEvent) => {
    if (event.deltaY < 0) readingUntil.current = Date.now() + 8000
    else if (box.current && box.current.scrollHeight - box.current.scrollTop - box.current.clientHeight < 40) readingUntil.current = 0
  }

  return (
    <div className="stream" ref={box} onWheel={onWheel}>
      {items.map((item) =>
        item.kind === "user" ? (
          <p key={item.id} className="line line-user">
            <span className="caret">›</span>
            {item.text}
          </p>
        ) : (
          <p key={item.id} className={`line line-assistant${item.done ? "" : " streaming"}`}>
            {item.text || "…"}
          </p>
        )
      )}
    </div>
  )
}
