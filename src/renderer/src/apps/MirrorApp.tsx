import { useCallback, useEffect, useRef, useState } from "react"
import type { CapturableWindow } from "../../../shared/types"
import type { MirrorSeed } from "./types"

/**
 * Miroir de fenêtre Windows.
 *
 * Une vraie fenêtre Windows ne peut pas être greffée dans JARVIS : Chromium
 * recouvre toute fenêtre native posée dans la sienne (vérifié). On en diffuse
 * donc le contenu en flux vidéo (capture matérielle d'Electron), serti dans un
 * cadre holographique. L'affichage est fidèle et fluide ; en revanche c'est une
 * vue, pas un pilotage : les clics vont à la vraie fenêtre, pas au miroir.
 */
export function MirrorApp({ seed }: { seed: MirrorSeed | null }) {
  const [list, setList] = useState<CapturableWindow[] | null>(null)
  const [active, setActive] = useState<CapturableWindow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [holo, setHolo] = useState(true)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }, [])

  const refresh = useCallback(async () => {
    try {
      setList(await window.jarvis.windows())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void refresh()
    return stop
  }, [refresh, stop])

  const show = useCallback(
    async (target: CapturableWindow) => {
      stop()
      setError(null)
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            // Contraintes Electron : diffuse la fenetre designee.
            mandatory: {
              chromeMediaSource: "desktop",
              chromeMediaSourceId: target.id,
              // 5 images/s et resolution plafonnee : reduit le cout CPU
              // d'environ 40 % par rapport a 8 fps pleine resolution.
              maxFrameRate: 5,
              maxWidth: 960,
              maxHeight: 640
            }
          } as MediaTrackConstraints
        })
        stream.current = media
        // L'élément <video> n'existe qu'après ce rendu : l'attache se fait
        // dans l'effet ci-dessous, sinon la référence est encore nulle.
        setActive(target)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [stop]
  )

  // Branche le flux sur la balise vidéo une fois celle-ci montée.
  useEffect(() => {
    const el = video.current
    if (!active || !el || !stream.current) return
    el.srcObject = stream.current
    void el.play().catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }, [active])

  // Ouverture par la voix : « Jarvis, affiche la fenêtre Chrome ».
  useEffect(() => {
    if (!seed?.match || !list?.length) return
    const needle = seed.match.toLowerCase()
    const hit = list.find((w) => w.name.toLowerCase().includes(needle))
    if (hit) void show(hit)
  }, [seed?.id, seed?.match, list, show])

  if (active) {
    return (
      <div className="mirror">
        <div className="mirror-bar">
          <span className="mirror-name">{active.name}</span>
          <button
            type="button"
            className="mirror-back"
            data-on={holo ? "1" : undefined}
            onClick={() => setHolo((v) => !v)}
            title="Teinte holographique"
          >
            HOLO
          </button>
          <button
            type="button"
            className="mirror-back"
            onClick={() => {
              stop()
              setActive(null)
              void refresh()
            }}
          >
            ← FENÊTRES
          </button>
        </div>
        <div className="mirror-stage" data-holo={holo ? "1" : undefined}>
          <video ref={video} className="mirror-video" muted playsInline />
          <span className="mirror-scan" aria-hidden />
        </div>
        {error && <p className="mirror-error">{error}</p>}
      </div>
    )
  }

  return (
    <div className="mirror">
      <div className="mirror-bar">
        <span className="mirror-name">FENÊTRES DÉTECTÉES</span>
        <button type="button" className="mirror-back" onClick={() => void refresh()}>
          ACTUALISER
        </button>
      </div>

      {error && <p className="mirror-error">{error}</p>}

      <div className="mirror-grid">
        {list === null && <p className="mirror-empty">Analyse des fenêtres…</p>}
        {list?.length === 0 && <p className="mirror-empty">Aucune autre fenêtre ouverte, monsieur.</p>}

        {list?.map((win) => (
          <button type="button" key={win.id} className="mirror-card" onClick={() => void show(win)}>
            <span className="mirror-thumb">
              {win.thumbnail ? <img src={win.thumbnail} alt="" /> : <span className="mirror-noimg">◻</span>}
            </span>
            <span className="mirror-caption">
              {win.icon && <img className="mirror-icon" src={win.icon} alt="" />}
              <span className="mirror-title">{win.name}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
