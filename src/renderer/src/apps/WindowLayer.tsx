import type { PanelData } from "../../../shared/panel"
import type { JarvisApp } from "../../../shared/types"
import { CalculatorApp } from "./CalculatorApp"
import { ExplorerApp } from "./ExplorerApp"
import { MonitorApp } from "./MonitorApp"
import { MirrorApp } from "./MirrorApp"
import { NotepadApp } from "./NotepadApp"
import { PanelApp } from "./PanelApp"
import { DashboardApp } from "./DashboardApp"
import { GlobeApp } from "./GlobeApp"
import { FixScreenApp } from "./FixScreenApp"
import { PlayerApp } from "./PlayerApp"
import { SkillsApp } from "./SkillsApp"
import { TerminalApp, type ShellTrace } from "./TerminalApp"
import { WindowFrame } from "./WindowFrame"
import type {
  AppWindow,
  CalcSeed,
  ExplorerSeed,
  GlobeSeed,
  MirrorSeed,
  NotepadSeed,
  PlayerSeed,
  TerminalSeed
} from "./types"

type Props = {
  windows: AppWindow[]
  metrics: { cpu: number; mem: number }
  model: string
  voice: "ready" | "off" | "error"
  notepadSeed: NotepadSeed | null
  explorerSeed: ExplorerSeed | null
  calcSeed: CalcSeed | null
  terminalSeed: TerminalSeed | null
  mirrorSeed: MirrorSeed | null
  playerSeed: PlayerSeed | null
  globeSeed: GlobeSeed | null
  panel: PanelData | null
  trace: ShellTrace | null
  onOpen: (app: JarvisApp) => void
  onClose: (app: JarvisApp) => void
  onFocus: (app: JarvisApp) => void
  onMinimize: (app: JarvisApp) => void
  onToggleMax: (app: JarvisApp) => void
  onMove: (app: JarvisApp, x: number, y: number) => void
  onResize: (app: JarvisApp, w: number, h: number) => void
  onEditText: (path: string, content: string) => void
  onSend: (text: string) => void
  onTileAll: () => void
}

export function WindowLayer({
  windows,
  metrics,
  model,
  voice,
  notepadSeed,
  explorerSeed,
  calcSeed,
  terminalSeed,
  mirrorSeed,
  playerSeed,
  globeSeed,
  panel,
  trace,
  onOpen,
  onClose,
  onFocus,
  onMinimize,
  onToggleMax,
  onMove,
  onResize,
  onEditText,
  onSend,
  onTileAll
}: Props) {
  if (!windows.length) return null

  const top = Math.max(...windows.map((item) => item.z))

  return (
    <div className="window-layer">
      {windows.map((win) => (
        <WindowFrame
          key={win.app}
          win={win}
          onFocus={() => onFocus(win.app)}
          onClose={() => onClose(win.app)}
          onMinimize={() => onMinimize(win.app)}
          onToggleMax={() => onToggleMax(win.app)}
          onMove={(x, y) => onMove(win.app, x, y)}
          onResize={(w, h) => onResize(win.app, w, h)}
        >
          {win.app === "notepad" && <NotepadApp seed={notepadSeed} />}
          {win.app === "explorer" && <ExplorerApp seed={explorerSeed} onEditText={onEditText} />}
          {win.app === "calculator" && <CalculatorApp seed={calcSeed} />}
          {win.app === "terminal" && <TerminalApp seed={terminalSeed} trace={trace} />}
          {win.app === "skills" && <SkillsApp onSend={onSend} />}
          {win.app === "mirror" && <MirrorApp seed={mirrorSeed} />}
          {win.app === "player" && <PlayerApp seed={playerSeed} />}
          {win.app === "globe" && <GlobeApp seed={globeSeed} />}
          {win.app === "fixscreen" && <FixScreenApp />}
          {win.app === "dashboard" &&<DashboardApp metrics={metrics} model={model} voice={voice} />}
          {win.app === "panel" && <PanelApp data={panel} />}
          {win.app === "monitor" && (
            <MonitorApp metrics={metrics} model={model} voice={voice} />
          )}
        </WindowFrame>
      ))}

      <div className="holo-dock">
        <span className="holo-dock-label">INTERFACE</span>
        {windows.filter((w) => !w.minimized).length > 1 && (
          <button
            type="button"
            className="holo-dock-item holo-dock-tile"
            onClick={onTileAll}
            title="Mosaique"
          >
            <span className="holo-dock-dot" />
            MOSAIQUE
          </button>
        )}
        {windows.map((win) => (
          <button
            type="button"
            key={win.app}
            className="holo-dock-item"
            data-active={win.z === top && !win.minimized ? "1" : "0"}
            data-minimized={win.minimized ? "1" : "0"}
            onClick={() => onOpen(win.app)}
            title={win.minimized ? "Restaurer" : "Focaliser"}
          >
            <span className="holo-dock-dot" />
            {win.title}
          </button>
        ))}
      </div>
    </div>
  )
}
