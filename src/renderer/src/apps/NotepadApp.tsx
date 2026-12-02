import { useEffect, useRef, useState } from "react"
import type { NotepadSeed } from "./types"

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

export function NotepadApp({ seed }: { seed: NotepadSeed | null }) {
  const [text, setText] = useState("")
  const [file, setFile] = useState<string | null>(null)
  const [status, setStatus] = useState("DOCUMENT VIERGE")
  const lastSeed = useRef(0)

  useEffect(() => {
    if (!seed || seed.id === lastSeed.current) return
    lastSeed.current = seed.id
    setText((previous) =>
      seed.append ? (previous ? `${previous}\n${seed.text}` : seed.text) : seed.text
    )
    if (seed.path) setFile(seed.path)
    setStatus(
      seed.path
        ? "FICHIER OUVERT DEPUIS L'EXPLORATEUR"
        : seed.append
          ? "TEXTE AJOUTÉ PAR JARVIS"
          : "TEXTE ÉCRIT PAR JARVIS"
    )
  }, [seed])

  const reset = () => {
    setText("")
    setFile(null)
    setStatus("NOUVEAU DOCUMENT")
  }

  const open = async () => {
    try {
      const result = await window.jarvis.openText()
      if (!result) return
      setText(result.content)
      setFile(result.path)
      setStatus("FICHIER OUVERT")
    } catch (error) {
      setStatus(`ERREUR : ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const save = async () => {
    try {
      const target = await window.jarvis.saveText(file ? baseName(file) : "note-jarvis.txt", text)
      if (!target) return
      setFile(target)
      setStatus("FICHIER ENREGISTRÉ")
    } catch (error) {
      setStatus(`ERREUR : ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return (
    <div className="app-notepad">
      <div className="app-toolbar">
        <button type="button" onClick={reset}>
          NOUVEAU
        </button>
        <button type="button" onClick={open}>
          OUVRIR
        </button>
        <button type="button" onClick={save}>
          ENREGISTRER
        </button>
        <span className="app-toolbar-spacer" />
        <span className="app-meta">{text.length} CAR.</span>
      </div>

      <textarea
        className="notepad-area"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setStatus("MODIFIÉ")
        }}
        spellCheck={false}
        placeholder="Saisissez votre texte, monsieur…"
      />

      <footer className="app-footer">
        <span className="app-status">{status}</span>
        <span className="app-path" title={file ?? undefined}>
          {file ?? "SANS TITRE"}
        </span>
      </footer>
    </div>
  )
}
