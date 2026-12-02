import { useCallback, useRef, useState } from "react"
import type { JarvisApp } from "../../../shared/types"
import { APP_SIZES, APP_TITLES, type AppWindow } from "./types"

/**
 * Place une nouvelle fenetre sans chevaucher les fenetres visibles existantes.
 * Essaie d'abord la position en cascade, puis balaye la zone en grille.
 * En dernier recours, revient a la cascade classique.
 */
function bestPosition(
  existing: AppWindow[],
  w: number,
  h: number,
  step: number
): { x: number; y: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const visible = existing.filter((item) => !item.minimized)
  const GUTTER = 16

  // Cascade : pas de 32/26 depuis le coin gauche, marge 80 px pour le HUD.
  const cx = 80 + (step % 7) * 32
  const cy = 30 + (step % 7) * 26

  if (!visible.length) return { x: cx, y: cy }

  const overlaps = (x: number, y: number) =>
    visible.some(
      (other) =>
        x < other.x + other.w + GUTTER &&
        x + w + GUTTER > other.x &&
        y < other.y + other.h + GUTTER &&
        y + h + GUTTER > other.y
    )

  // La cascade n'est pas obstruee : on la garde.
  if (!overlaps(cx, cy) && cx + w < vw && cy + h < vh) return { x: cx, y: cy }

  // Balayage en grille de 40 px pour trouver un espace libre.
  const STEP = 40
  for (let y = 30; y + h < vh; y += STEP) {
    for (let x = 80; x + w < vw; x += STEP) {
      if (!overlaps(x, y)) return { x, y }
    }
  }

  // L'ecran est sature : on revient a la cascade.
  return { x: cx, y: cy }
}

export function useAppWindows() {
  const [windows, setWindows] = useState<AppWindow[]>([])
  const depth = useRef(20)
  const cascade = useRef(0)

  const focus = useCallback((app: JarvisApp) => {
    setWindows((previous) => {
      const target = previous.find((item) => item.app === app)
      if (!target || target.z === depth.current) return previous
      const z = ++depth.current
      return previous.map((item) => (item.app === app ? { ...item, z } : item))
    })
  }, [])

  const open = useCallback((app: JarvisApp) => {
    setWindows((previous) => {
      const existing = previous.find((item) => item.app === app)
      const z = ++depth.current

      if (existing) {
        return previous.map((item) =>
          item.app === app ? { ...item, z, minimized: false } : item
        )
      }

      const raw = APP_SIZES[app]
      // Plafonner a 85 % de l'ecran.
      const w = Math.min(raw.w, Math.floor(window.innerWidth * 0.85))
      const h = Math.min(raw.h, Math.floor(window.innerHeight * 0.85))
      const step = cascade.current++
      const { x, y } = bestPosition(previous, w, h, step)

      return [
        ...previous,
        {
          app,
          title: APP_TITLES[app],
          x,
          y,
          w,
          h,
          z,
          minimized: false,
          maximized: false
        }
      ]
    })
  }, [])

  const close = useCallback((app: JarvisApp) => {
    setWindows((previous) => previous.filter((item) => item.app !== app))
  }, [])

  const minimize = useCallback((app: JarvisApp) => {
    setWindows((previous) =>
      previous.map((item) => (item.app === app ? { ...item, minimized: true } : item))
    )
  }, [])

  const toggleMax = useCallback((app: JarvisApp) => {
    setWindows((previous) =>
      previous.map((item) =>
        item.app === app ? { ...item, maximized: !item.maximized, minimized: false } : item
      )
    )
  }, [])

  const move = useCallback((app: JarvisApp, x: number, y: number) => {
    setWindows((previous) =>
      previous.map((item) => (item.app === app ? { ...item, x, y } : item))
    )
  }, [])

  const resize = useCallback((app: JarvisApp, w: number, h: number) => {
    setWindows((previous) =>
      previous.map((item) => (item.app === app ? { ...item, w, h } : item))
    )
  }, [])

  /** Dispose toutes les fenetres visibles en mosaique sans chevauchement. */
  const tileAll = useCallback(() => {
    setWindows((previous) => {
      const visible = previous.filter((item) => !item.minimized)
      if (visible.length <= 1) return previous
      const vw = window.innerWidth - 80   // marge HUD gauche
      const vh = window.innerHeight - 50  // marge dock bas
      const cols = visible.length <= 2 ? 2 : visible.length <= 4 ? 2 : 3
      const rows = Math.ceil(visible.length / cols)
      const cellW = Math.floor(vw / cols) - 8
      const cellH = Math.floor(vh / rows) - 8
      let i = 0
      return previous.map((item) => {
        if (item.minimized) return item
        const col = i % cols
        const row = Math.floor(i / cols)
        i++
        return {
          ...item,
          x: 80 + col * (cellW + 8),
          y: 4 + row * (cellH + 8),
          w: cellW,
          h: cellH,
          maximized: false
        }
      })
    })
  }, [])

  return { windows, open, close, focus, minimize, toggleMax, move, resize, tileAll }
}
