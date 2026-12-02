import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import type { TerminalSeed } from "./types"

type Line = { kind: "in" | "out" | "meta" | "agent"; text: string; code?: number }

/** Commande lancée par l'agent, retransmise par le processus principal. */
export type ShellTrace = {
  id: string
  command?: string
  output?: string
  status?: "running" | "ok" | "error"
  seq: number
}

const WELCOME: Line[] = [
  { kind: "meta", text: "JARVIS // POWERSHELL - interface sécurisée" },
  { kind: "meta", text: "Tapez une commande, monsieur." }
]

export function TerminalApp({ seed, trace }: { seed: TerminalSeed | null; trace: ShellTrace | null }) {
  const [lines, setLines] = useState<Line[]>(WELCOME)
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [lastSeed, setLastSeed] = useState(0)
  const view = useRef<HTMLDivElement>(null)

  const run = async (command: string) => {
    const clean = command.trim()
    if (!clean || busy) return

    setHistory((previous) => [...previous.filter((item) => item !== clean), clean].slice(-80))
    setCursor(-1)
    setLines((previous) => [...previous, { kind: "in" as const, text: clean }].slice(-300))
    setBusy(true)

    try {
      const result = await window.jarvis.run(clean)
      setLines((previous) =>
        [
          ...previous,
          {
            kind: "out" as const,
            text: result.output || "(aucune sortie)",
            code: result.code
          }
        ].slice(-300)
      )
    } catch (error) {
      setLines((previous) =>
        [
          ...previous,
          {
            kind: "out" as const,
            text: error instanceof Error ? error.message : String(error),
            code: 1
          }
        ].slice(-300)
      )
    } finally {
      setBusy(false)
    }
  }

  // Les commandes de l'agent s'inscrivent ici au fil de l'eau.
  const [lastTrace, setLastTrace] = useState(0)
  useEffect(() => {
    if (!trace || trace.seq === lastTrace) return
    setLastTrace(trace.seq)
    setLines((previous) => {
      const next = [...previous]
      if (trace.command) next.push({ kind: "agent", text: trace.command })
      if (trace.output !== undefined) {
        next.push({
          kind: "out",
          text: trace.output.trim() || "(aucune sortie)",
          code: trace.status === "error" ? 1 : 0
        })
      }
      return next.slice(-300)
    })
  }, [trace, lastTrace])

  useEffect(() => {
    if (!seed || seed.id === lastSeed) return
    setLastSeed(seed.id)
    void run(seed.command)
  }, [seed, lastSeed])

  useEffect(() => {
    view.current?.scrollTo({ top: view.current.scrollHeight })
  }, [lines, busy])

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault()
      const command = input
      setInput("")
      void run(command)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      if (!history.length) return
      const next = cursor < 0 ? history.length - 1 : Math.max(0, cursor - 1)
      setCursor(next)
      setInput(history[next])
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      if (cursor < 0) return
      const next = cursor + 1
      if (next >= history.length) {
        setCursor(-1)
        setInput("")
      } else {
        setCursor(next)
        setInput(history[next])
      }
    }
    if (event.key === "l" && event.ctrlKey) {
      event.preventDefault()
      setLines([])
    }
  }

  return (
    <div className="app-terminal">
      <div className="terminal-view" ref={view}>
        {lines.map((line, index) => (
          <div key={index} className={`terminal-line terminal-${line.kind}`}>
            {line.kind === "in" ? <span className="terminal-prompt">PS&gt;</span> : null}
            {line.kind === "agent" ? <span className="terminal-prompt terminal-jp">J&gt;</span> : null}
            <span>{line.text}</span>
            {line.kind === "out" && line.code ? (
              <span className="terminal-code">code {line.code}</span>
            ) : null}
          </div>
        ))}
        {busy && <div className="terminal-line terminal-meta">exécution…</div>}
      </div>

      <div className="terminal-input">
        <span className="terminal-prompt">PS&gt;</span>
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={keyDown}
          spellCheck={false}
          autoFocus
          placeholder={busy ? "…" : "commande"}
          disabled={busy}
        />
      </div>
    </div>
  )
}
