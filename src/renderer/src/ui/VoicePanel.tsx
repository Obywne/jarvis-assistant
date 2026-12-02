import { useEffect, useState } from "react"
import type { VoiceState } from "../../../shared/types"

const SAMPLE =
  "Système en ligne, monsieur. Tous les sous-systèmes sont opérationnels. Je suis à votre entière disposition."

const ENGINE_LABEL: Record<VoiceState["engine"], string> = {
  edge: "EDGE NEURAL · FR",
  fish: "FISH AUDIO",
  eleven: "ELEVENLABS · CINÉMA"
}

const engineTitle = (cfg: VoiceState) => {
  if (cfg.engine !== "fish") return ENGINE_LABEL[cfg.engine]
  const voice = cfg.fishVoices.find((model) => model.id === cfg.fishModel)
  return `FISH AUDIO · ${(voice?.label ?? "JARVIS").toUpperCase()}`
}

const percent = (value: number) => `${value > 0 ? "+" : ""}${Math.round(value)} %`
const depthLabel = (value: number) => {
  const semitones = Math.log2(value) * 12
  return `${semitones.toFixed(1).replace(".", ",")} ½ ton`
}

export function VoicePanel({
  onClose,
  onChanged,
  onPreview
}: {
  onClose: () => void
  onChanged: () => void
  onPreview: () => void | Promise<void>
}) {
  const [cfg, setCfg] = useState<VoiceState | null>(null)
  const [rate, setRate] = useState(-5)
  const [depth, setDepth] = useState(0.955)
  const [fishKey, setFishKey] = useState("")
  const [elevenKey, setElevenKey] = useState("")
  const [elevenVoice, setElevenVoice] = useState("")
  const [tab, setTab] = useState<"fish" | "eleven">("fish")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)

  const adopt = (next: VoiceState) => {
    setCfg(next)
    setRate(next.rate)
    setDepth(next.depth)
    if (next.elevenVoice) setElevenVoice(next.elevenVoice)
  }

  useEffect(() => {
    let alive = true
    void window.jarvis
      .voiceGet()
      .then((next) => {
        if (alive) adopt(next)
      })
      .catch(() => setStatus("Réglages indisponibles."))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const choose = async (id: string) => {
    setBusy(true)
    try {
      const next = await window.jarvis.voiceSet({ preset: id })
      adopt(next)
      onChanged()
      setStatus(`Profil « ${next.presetLabel} » sélectionné.`)
      await onPreview()
    } catch {
      setStatus("Impossible de changer de profil.")
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    try {
      const next = await window.jarvis.voiceSet({ rate, depth })
      adopt(next)
      onChanged()
      setStatus("Réglage appliqué.")
    } catch {
      setStatus("Impossible d'appliquer ce réglage.")
    }
  }

  const saveFish = async () => {
    if (!fishKey.trim()) {
      setStatus("Collez d'abord une clé Fish Audio.")
      return
    }
    setBusy(true)
    try {
      const next = await window.jarvis.voiceSet({ fishKey, engine: "fish" })
      adopt(next)
      onChanged()
      setFishKey("")
      setStatus("Clé Fish Audio active. Voix de majordome sélectionnée.")
      await onPreview()
    } catch {
      setStatus("Clé refusée ou enregistrement impossible.")
    } finally {
      setBusy(false)
    }
  }

  const saveEleven = async () => {
    if (!elevenKey.trim()) {
      setStatus("Collez d'abord une clé ElevenLabs.")
      return
    }
    setBusy(true)
    try {
      const next = await window.jarvis.voiceSet({
        elevenKey,
        elevenVoice,
        engine: "eleven"
      })
      adopt(next)
      onChanged()
      setElevenKey("")
      setStatus("Clé ElevenLabs active.")
      await onPreview()
    } catch {
      setStatus("Clé refusée ou enregistrement impossible.")
    } finally {
      setBusy(false)
    }
  }

  const chooseFishModel = async (id: string) => {
    setBusy(true)
    try {
      const next = await window.jarvis.voiceSet({ fishModel: id })
      adopt(next)
      onChanged()
      setStatus("Modèle de voix sélectionné.")
      if (next.hasFish) await onPreview()
    } catch {
      setStatus("Impossible de changer de modèle.")
    } finally {
      setBusy(false)
    }
  }

  const useEdge = async () => {
    setBusy(true)
    try {
      const next = await window.jarvis.voiceSet({ engine: "edge" })
      adopt(next)
      onChanged()
      setStatus("Voix Edge sélectionnée.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="voice-backdrop" onPointerDown={onClose}>
      <section
        className="voice-panel"
        onPointerDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-label="Calibrage vocal"
      >
        <header className="voice-head">
          <span className="voice-glyph">◈</span>
          <div>
            <h2>CALIBRAGE VOCAL</h2>
            <p>Timbre, profondeur et moteur de synthèse</p>
          </div>
          <span className="voice-spacer" />
          <button type="button" className="voice-x" onClick={onClose} title="Fermer">
            ×
          </button>
        </header>

        <div className="voice-body">
          <div className="voice-engine" data-engine={cfg?.engine ?? "edge"}>
            <span className="voice-engine-dot" />
            <span className="voice-engine-name">
              {cfg ? engineTitle(cfg) : "DÉTECTION…"}
            </span>
            <span className="voice-engine-note">
              {cfg?.engine === "fish"
                ? "voix grave de majordome"
                : cfg?.engine === "eleven"
                  ? "voix cinématographique"
                  : "sans clé, sans compte"}
            </span>
          </div>

          <div className="voice-presets">
            {(cfg?.presets ?? []).map((preset) => (
              <button
                type="button"
                key={preset.id}
                className="voice-preset"
                data-active={cfg?.preset === preset.id ? "1" : "0"}
                disabled={busy}
                onClick={() => void choose(preset.id)}
              >
                <span className="voice-preset-name">{preset.label}</span>
                <span className="voice-preset-blurb">{preset.blurb}</span>
              </button>
            ))}
          </div>

          <div className="voice-sliders">
            <label className="voice-slider">
              <span>
                GRAVITÉ <b>{depthLabel(depth)}</b>
              </span>
              <input
                type="range"
                min={0.9}
                max={1.005}
                step={0.002}
                value={depth}
                onChange={(event) => setDepth(Number(event.target.value))}
                onPointerUp={() => void commit()}
                onKeyUp={() => void commit()}
              />
            </label>

            <label className="voice-slider">
              <span>
                DÉBIT <b>{percent(rate)}</b>
              </span>
              <input
                type="range"
                min={-20}
                max={5}
                step={1}
                value={rate}
                onChange={(event) => setRate(Number(event.target.value))}
                onPointerUp={() => void commit()}
                onKeyUp={() => void commit()}
              />
            </label>
          </div>

          <button type="button" className="voice-preview" onClick={() => void onPreview()} disabled={busy}>
            <span className="voice-preview-ring" />
            ÉCOUTER LA VOIX
          </button>

          <div className="voice-tabs">
            <button
              type="button"
              data-active={tab === "fish" ? "1" : "0"}
              onClick={() => setTab("fish")}
            >
              VOIX JARVIS · FISH AUDIO
            </button>
            <button
              type="button"
              data-active={tab === "eleven" ? "1" : "0"}
              onClick={() => setTab("eleven")}
            >
              ELEVENLABS
            </button>
          </div>

          {tab === "fish" ? (
            <div className="voice-key">
              <p>
                La bibliothèque Fish Audio contient des répliques francophones de JARVIS. Choisissez
                un modèle, puis activez la clé gratuite.
              </p>
              <div className="voice-models">
                {(cfg?.fishVoices ?? []).map((model) => (
                  <button
                    type="button"
                    key={model.id}
                    data-active={cfg?.fishModel === model.id ? "1" : "0"}
                    disabled={busy}
                    onClick={() => void chooseFishModel(model.id)}
                  >
                    <span>{model.label}</span>
                    <em>{model.blurb}</em>
                  </button>
                ))}
              </div>
              <div className="voice-key-row">
                <input
                  type="password"
                  value={fishKey}
                  onChange={(event) => setFishKey(event.target.value)}
                  placeholder={cfg?.hasFish ? "clé active - coller une nouvelle clé" : "clé API Fish Audio"}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button type="button" onClick={() => void saveFish()} disabled={busy}>
                  ACTIVER
                </button>
              </div>
              <div className="voice-key-actions">
                <button
                  type="button"
                  className="voice-link"
                  onClick={() =>
                    void window.jarvis.openExternal("https://fish.audio/app/developers/get-started/")
                  }
                >
                  OBTENIR UNE CLÉ GRATUITE ↗
                </button>
                {cfg?.hasFish && <span className="voice-ok">CLÉ ACTIVE</span>}
              </div>
            </div>
          ) : (
            <div className="voice-key">
              <p>
                ElevenLabs propose des voix de cinéma. Collez une clé et, si vous le souhaitez,
                l'identifiant d'une voix de la bibliothèque.
              </p>
              <div className="voice-key-row">
                <input
                  type="password"
                  value={elevenKey}
                  onChange={(event) => setElevenKey(event.target.value)}
                  placeholder={cfg?.hasEleven ? "clé active - coller une nouvelle clé" : "clé API ElevenLabs"}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button type="button" onClick={() => void saveEleven()} disabled={busy}>
                  ACTIVER
                </button>
              </div>
              <div className="voice-key-row">
                <input
                  type="text"
                  value={elevenVoice}
                  onChange={(event) => setElevenVoice(event.target.value)}
                  placeholder="identifiant de voix (optionnel)"
                  spellCheck={false}
                />
              </div>
              <div className="voice-key-actions">
                <button
                  type="button"
                  className="voice-link"
                  onClick={() => void window.jarvis.openExternal("https://elevenlabs.io/app/settings/api-keys")}
                >
                  OUVRIR ELEVENLABS ↗
                </button>
                {cfg?.hasEleven && <span className="voice-ok">CLÉ ACTIVE</span>}
              </div>
            </div>
          )}

          <div className="voice-footer">
            <button type="button" className="voice-edge" onClick={() => void useEdge()} disabled={busy}>
              REVENIR À EDGE
            </button>
            <span className="voice-status">{status}</span>
          </div>

          <p className="voice-note">
            La voix française originale de JARVIS (Philippe Faure) est protégée et ne peut pas être
            clonée. Fish Audio propose une réplique JARVIS dans sa bibliothèque.
          </p>
        </div>
      </section>
    </div>
  )
}
