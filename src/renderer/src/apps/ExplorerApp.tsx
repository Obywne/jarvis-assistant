import { useEffect, useState } from "react"
import type { DirEntry } from "../../../shared/types"
import type { ExplorerSeed } from "./types"

const TEXT_FILE = /\.(txt|md|json|csv|log|js|ts|tsx|css|html|xml|yml|yaml|ini|bat|ps1)$/i

function parentOf(value: string) {
  const clean = value.replace(/[\\/]+$/, "")
  if (/^[A-Za-z]:$/.test(clean)) return `${clean}\\`
  const index = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"))
  if (index < 0) return clean
  if (index === 2 && /^[A-Za-z]:/.test(clean)) return clean.slice(0, 3)
  return clean.slice(0, index)
}

function formatSize(size: number) {
  if (size < 1024) return `${size} o`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} Ko`
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} Mo`
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} Go`
}

function formatDate(value: number) {
  if (!value) return ""
  return new Date(value).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit"
  })
}

export function ExplorerApp({
  seed,
  onEditText
}: {
  seed: ExplorerSeed | null
  onEditText: (path: string, content: string) => void
}) {
  const [path, setPath] = useState("")
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [status, setStatus] = useState("CHARGEMENT")
  const [busy, setBusy] = useState(false)
  const [address, setAddress] = useState("")
  const [lastSeed, setLastSeed] = useState(0)

  const load = async (target?: string) => {
    setBusy(true)
    setStatus("LECTURE")
    try {
      const result = await window.jarvis.listDir(target)
      setPath(result.path)
      setAddress(result.path)
      setEntries(result.entries)
      setStatus(`${result.entries.length} ÉLÉMENTS`)
    } catch (error) {
      setStatus(`ERREUR : ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    if (!seed || seed.id === lastSeed) return
    setLastSeed(seed.id)
    void load(seed.path)
  }, [seed, lastSeed])

  const activate = async (entry: DirEntry) => {
    if (entry.dir) {
      await load(entry.path)
      return
    }

    if (TEXT_FILE.test(entry.name)) {
      const file = await window.jarvis.readText(entry.path)
      if (file) {
        onEditText(file.path, file.content)
        return
      }
    }
    await window.jarvis.openPath(entry.path)
  }

  return (
    <div className="app-explorer">
      <div className="app-toolbar">
        <button type="button" onClick={() => void load(parentOf(path))} disabled={!path}>
          ↑
        </button>
        <button type="button" onClick={() => void load(path)} disabled={busy}>
          ⟳
        </button>
        <input
          className="explorer-address"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void load(address)
          }}
          spellCheck={false}
        />
        <button type="button" onClick={() => void load(address)}>
          ALLER
        </button>
      </div>

      <div className="explorer-list">
        {entries.map((entry) => (
          <button
            type="button"
            key={entry.path}
            className="explorer-row"
            data-dir={entry.dir ? "1" : "0"}
            onDoubleClick={() => void activate(entry)}
            onClick={(event) => {
              if (event.detail === 1) event.currentTarget.focus()
            }}
          >
            <span className="explorer-icon">{entry.dir ? "▸" : "·"}</span>
            <span className="explorer-name">{entry.name}</span>
            <span className="explorer-size">{entry.dir ? "DOSSIER" : formatSize(entry.size)}</span>
            <span className="explorer-date">{formatDate(entry.mtime)}</span>
          </button>
        ))}
        {!entries.length && !busy && <p className="explorer-empty">Dossier vide.</p>}
      </div>

      <footer className="app-footer">
        <span className="app-status">{status}</span>
        <span className="app-path" title={path}>
          DOUBLE-CLIC POUR OUVRIR
        </span>
      </footer>
    </div>
  )
}
