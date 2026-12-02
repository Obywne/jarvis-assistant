import type { GlobePlace, JarvisApp } from "../../../shared/types"

export type AppWindow = {
  app: JarvisApp
  title: string
  x: number
  y: number
  w: number
  h: number
  z: number
  minimized: boolean
  maximized: boolean
}

export type NotepadSeed = { text: string; append: boolean; id: number; path?: string }
export type ExplorerSeed = { path?: string; id: number }
export type CalcSeed = { expression: string; id: number }
export type TerminalSeed = { command: string; id: number }
export type MirrorSeed = { match?: string; id: number }
export type PlayerSeed = { folder?: string; id: number }
export type GlobeSeed = { place: GlobePlace; id: number }

export const APP_TITLES: Record<JarvisApp, string> = {
  notepad: "BLOC-NOTES",
  explorer: "EXPLORATEUR",
  calculator: "CALCULATRICE",
  terminal: "TERMINAL",
  monitor: "MONITEUR SYSTEME",
  skills: "CAPACITES",
  mirror: "FENETRES WINDOWS",
  panel: "PROJECTION",
  player: "LECTEUR AUDIO",
  dashboard: "TABLEAU DE BORD",
  globe: "GLOBE HOLOGRAPHIQUE",
  fixscreen: "ECRAN DU PC FIXE"
}

/** Tailles par defaut, plafonnees a 85 % de l'ecran dans useAppWindows. */
export const APP_SIZES: Record<JarvisApp, { w: number; h: number }> = {
  notepad: { w: 560, h: 420 },
  explorer: { w: 620, h: 450 },
  calculator: { w: 320, h: 410 },
  terminal: { w: 620, h: 400 },
  monitor: { w: 480, h: 370 },
  skills: { w: 660, h: 500 },
  mirror: { w: 760, h: 520 },
  panel: { w: 680, h: 500 },
  player: { w: 440, h: 340 },
  dashboard: { w: 700, h: 460 },
  globe: { w: 640, h: 520 },
  fixscreen: { w: 760, h: 480 }
}
