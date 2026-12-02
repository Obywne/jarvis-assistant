import { useCallback, useEffect, useRef, useState } from "react"
import type { DirEntry } from "../../../shared/types"
import type { PlayerSeed } from "./types"

/**
 * Lecteur audio integre, style holographique.
 *
 * Lit les fichiers audio locaux (mp3, wav, ogg, flac, m4a, aac, wma, opus).
 * Le dossier par defaut est le dossier Musique de Windows. Claude peut ouvrir
 * un dossier precis en envoyant un evenement player_open avec folder.
 */
const AUDIO_EXT = /\.(mp3|wav|ogg|flac|m4a|aac|wma|opus)$/i

type Track = { name: string; path: string }

function formatTime(s: number): string {
  if (!Number.isFinite(s)) return "0:00"
  const min = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${min}:${sec.toString().padStart(2, "0")}`
}

export function PlayerApp({ seed }: { seed: PlayerSeed | null }) {
  const [folder, setFolder] = useState<string | null>(null)
  const [tracks, setTracks] = useState<Track[]>([])
  const [current, setCurrent] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.7)
  const [loading, setLoading] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  const raf = useRef(0)

  // Charge la liste des fichiers audio d'un dossier.
  const loadFolder = useCallback(async (dir?: string) => {
    setLoading(true)
    try {
      const result = await window.jarvis.listDir(dir)
      setFolder(result.path)
      const audios: Track[] = []
      const dirs: Track[] = []
      for (const entry of result.entries) {
        if (entry.dir) dirs.push({ name: entry.name, path: entry.path })
        else if (AUDIO_EXT.test(entry.name)) audios.push({ name: entry.name, path: entry.path })
      }
      // Sous-dossiers en tete, puis fichiers audio tries par nom.
      setTracks([...dirs.sort((a, b) => a.name.localeCompare(b.name)), ...audios.sort((a, b) => a.name.localeCompare(b.name))])
      setCurrent(-1)
    } catch {
      setTracks([])
    }
    setLoading(false)
  }, [])

  // Dossier initial : Musique de Windows.
  useEffect(() => {
    const musicDir = seed?.folder ?? `${process.env.USERPROFILE ?? "C:\\Users\\Public"}\\Music`
    void loadFolder(musicDir)
  }, [seed?.id, seed?.folder, loadFolder])

  // Cree l'element <audio> une seule fois.
  useEffect(() => {
    const el = new Audio()
    el.volume = volume
    audio.current = el

    el.addEventListener("ended", () => {
      setCurrent((prev) => {
        const next = prev + 1
        return next < tracks.length && !tracks[next].path.endsWith("\\") ? next : -1
      })
    })
    el.addEventListener("loadedmetadata", () => setDuration(el.duration))

    return () => {
      el.pause()
      el.src = ""
      cancelAnimationFrame(raf.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Synchro du volume.
  useEffect(() => {
    if (audio.current) audio.current.volume = volume
  }, [volume])

  // Quand current change, joue le morceau.
  useEffect(() => {
    const el = audio.current
    if (!el || current < 0 || current >= tracks.length) {
      setPlaying(false)
      return
    }
    const track = tracks[current]
    // Si c'est un dossier, on y entre.
    if (!AUDIO_EXT.test(track.name)) {
      void loadFolder(track.path)
      return
    }
    el.src = `file:///${track.path.replace(/\\/g, "/")}`
    void el.play()
    setPlaying(true)

    const tick = () => {
      setProgress(el.currentTime)
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, tracks])

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (el.paused) {
      void el.play()
      setPlaying(true)
    } else {
      el.pause()
      setPlaying(false)
    }
  }

  const prev = () => setCurrent((c) => Math.max(0, c - 1))
  const next = () => setCurrent((c) => Math.min(tracks.length - 1, c + 1))
  const seek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const t = Number(e.target.value)
    if (audio.current) audio.current.currentTime = t
    setProgress(t)
  }

  const goUp = () => {
    if (!folder) return
    const parent = folder.replace(/\\[^\\]+$/, "")
    if (parent && parent !== folder) void loadFolder(parent)
  }

  const trackName = current >= 0 && current < tracks.length
    ? tracks[current].name.replace(AUDIO_EXT, "")
    : "Aucun morceau"

  const audioTracks = tracks.filter((t) => AUDIO_EXT.test(t.name))
  const dirTracks = tracks.filter((t) => !AUDIO_EXT.test(t.name))

  return (
    <div className="player">
      {/* Barre de navigation */}
      <div className="player-nav">
        <button type="button" className="player-nav-btn" onClick={goUp} title="Dossier parent">
          ..
        </button>
        <span className="player-folder">{folder?.split("\\").pop() ?? "Musique"}</span>
        <span className="player-count">{audioTracks.length} piste{audioTracks.length !== 1 ? "s" : ""}</span>
      </div>

      {/* Controles */}
      <div className="player-controls">
        <button type="button" className="player-btn" onClick={prev} title="Precedent">⏮</button>
        <button type="button" className="player-btn player-btn-main" onClick={toggle} title={playing ? "Pause" : "Lecture"}>
          {playing ? "⏸" : "▶"}
        </button>
        <button type="button" className="player-btn" onClick={next} title="Suivant">⏭</button>
      </div>

      <div className="player-track-name">{trackName}</div>

      {/* Barre de progression */}
      <div className="player-progress">
        <span className="player-time">{formatTime(progress)}</span>
        <input
          type="range"
          className="player-seek"
          min={0}
          max={duration || 0}
          step={0.5}
          value={progress}
          onChange={seek}
        />
        <span className="player-time">{formatTime(duration)}</span>
      </div>

      {/* Volume */}
      <div className="player-vol">
        <span className="player-vol-label">VOL</span>
        <input
          type="range"
          className="player-seek player-vol-bar"
          min={0}
          max={1}
          step={0.02}
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
        />
      </div>

      {/* Liste */}
      <div className="player-list">
        {loading && <p className="player-empty">Chargement...</p>}
        {!loading && !tracks.length && <p className="player-empty">Aucun fichier audio ici.</p>}

        {dirTracks.map((t) => (
          <button
            type="button"
            key={t.path}
            className="player-item player-item-dir"
            onClick={() => void loadFolder(t.path)}
          >
            📁 {t.name}
          </button>
        ))}

        {audioTracks.map((t, i) => {
          const idx = tracks.indexOf(t)
          return (
            <button
              type="button"
              key={t.path}
              className={`player-item${idx === current ? " player-item-active" : ""}`}
              onClick={() => setCurrent(idx)}
            >
              <span className="player-item-num">{String(i + 1).padStart(2, "0")}</span>
              <span className="player-item-name">{t.name.replace(AUDIO_EXT, "")}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
