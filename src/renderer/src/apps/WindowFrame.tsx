import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import type { AppWindow } from "./types"

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

const HEADER = 38

type Props = {
  win: AppWindow
  onFocus: () => void
  onClose: () => void
  onMinimize: () => void
  onToggleMax: () => void
  onMove: (x: number, y: number) => void
  onResize: (w: number, h: number) => void
  children: ReactNode
}

export function WindowFrame({
  win,
  onFocus,
  onClose,
  onMinimize,
  onToggleMax,
  onMove,
  onResize,
  children
}: Props) {
  const drag = useRef<{
    mode: "move" | "resize"
    px: number
    py: number
    x: number
    y: number
    w: number
    h: number
  } | null>(null)

  const layer = (element: HTMLElement) =>
    element.closest(".window-layer") as HTMLElement | null

  const begin = (mode: "move" | "resize") => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    if (mode === "move") {
      if (win.maximized) return
      if ((event.target as HTMLElement).closest("[data-no-drag]")) return
    }

    onFocus()
    drag.current = {
      mode,
      px: event.clientX,
      py: event.clientY,
      x: win.x,
      y: win.y,
      w: win.w,
      h: win.h
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.stopPropagation()
  }

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state) return

    const host = layer(event.currentTarget)
    if (!host) return
    const bounds = host.getBoundingClientRect()
    const dx = event.clientX - state.px
    const dy = event.clientY - state.py

    if (state.mode === "move") {
      onMove(
        Math.round(clamp(state.x + dx, 0, bounds.width - win.w)),
        Math.round(clamp(state.y + dy, 0, bounds.height - HEADER))
      )
    } else {
      onResize(
        Math.round(clamp(state.w + dx, 300, bounds.width - win.x)),
        Math.round(clamp(state.h + dy, 170, bounds.height - win.y))
      )
    }
  }

  const end = (event: ReactPointerEvent<HTMLElement>) => {
    drag.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* ignore */
    }
  }

  const style: CSSProperties = win.maximized
    ? { zIndex: win.z }
    : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z }

  return (
    <section
      className={`holo-window${win.maximized ? " holo-maximized" : ""}`}
      data-app={win.app}
      data-minimized={win.minimized ? "1" : "0"}
      style={style}
      onPointerDown={onFocus}
    >
      <header
        className="holo-head"
        onPointerDown={begin("move")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={onToggleMax}
      >
        <span className="holo-glyph" aria-hidden>
          ◈
        </span>
        <span className="holo-title">{win.title}</span>
        <span className="holo-spacer" />
        <span className="holo-status">LIEN SÉCURISÉ</span>
        <span className="holo-controls" data-no-drag>
          <button type="button" className="holo-control" onClick={onMinimize} title="Réduire">
            –
          </button>
          <button type="button" className="holo-control" onClick={onToggleMax} title="Agrandir">
            □
          </button>
          <button type="button" className="holo-control holo-close" onClick={onClose} title="Fermer">
            ×
          </button>
        </span>
      </header>

      <div className="holo-body">{children}</div>

      {!win.maximized && (
        <span
          className="holo-resize"
          onPointerDown={begin("resize")}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          aria-hidden
        />
      )}
    </section>
  )
}
