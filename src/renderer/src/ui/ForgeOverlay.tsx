import { useCallback, useEffect, useRef, useState } from "react"
import type { ForgeJob, JarvisEvent } from "../../../shared/types"

/**
 * Atelier : suivi holographique des creations faites sur le PC fixe.
 * Photo scannee au laser pendant la generation, anneaux qui tournent au rythme
 * du travail, puis le resultat qui se materialise. Deposer une photo sur la
 * fenetre ouvre la consigne de l'atelier.
 */
const MODES: Record<ForgeJob["mode"], string> = { image: "CREATION", visage: "TRANSFORMATION", retouche: "RETOUCHE", video: "VIDEO" }

const HEX = Array.from({ length: 28 }, (_, i) => {
  const h = (n: number) => ((n * 2654435761) >>> 0).toString(16).toUpperCase().padStart(8, "0").slice(0, 4)
  return `${h(i + 7)}:${h(i * 3 + 1)} ${["SYN", "LAT", "VAE", "ATT", "DIF", "NRM"][i % 6]} ${i % 4 === 0 ? "OK" : h(i + 99).slice(0, 2)}`
})

async function blobUrl(id: string, source = false): Promise<string | null> {
  const file = await window.jarvis.forgeFile(id, source)
  return file ? URL.createObjectURL(new Blob([file.data], { type: file.mime })) : null
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
}

export function ForgeOverlay() {
  const [jobs, setJobs] = useState<Record<string, ForgeJob>>({})
  const [shown, setShown] = useState<string | null>(null)
  const [minimized, setMinimized] = useState(false)
  const [media, setMedia] = useState<Record<string, { src?: string; out?: string }>>({})
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [, tick] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [pending, setPending] = useState<{ data: ArrayBuffer; url: string } | null>(null)
  const [text, setText] = useState("")
  const loading = useRef(new Set<string>())

  // Suivi des travaux : le plus recent s'affiche tout seul.
  useEffect(
    () =>
      window.jarvis.onEvent((event: JarvisEvent) => {
        if (event.type !== "forge") return
        const job = event.job
        setJobs((all) => {
          if (!all[job.id]) {
            setShown(job.id)
            setMinimized(false)
          }
          return { ...all, [job.id]: job }
        })
      }),
    []
  )

  // Photo source et resultat, charges une seule fois.
  useEffect(() => {
    for (const job of Object.values(jobs)) {
      const key = `${job.id}:${job.status === "done" ? "out" : "src"}`
      if (loading.current.has(key)) continue
      if (job.hasSource) {
        const srcKey = `${job.id}:src`
        if (!loading.current.has(srcKey)) {
          loading.current.add(srcKey)
          void blobUrl(job.id, true).then((src) => src && setMedia((m) => ({ ...m, [job.id]: { ...m[job.id], src } })))
        }
      }
      if (job.status === "done") {
        loading.current.add(`${job.id}:out`)
        void blobUrl(job.id).then((out) => out && setMedia((m) => ({ ...m, [job.id]: { ...m[job.id], out } })))
      }
    }
  }, [jobs])

  const job = shown ? jobs[shown] : undefined
  const active = Object.values(jobs).filter((j) => j.status === "queued" || j.status === "running")

  // Chronometre, seulement pendant un travail.
  useEffect(() => {
    if (!active.length) return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [active.length])

  // Le resultat se materialise une fois charge, puis reste affiche.
  const out = job ? media[job.id]?.out : undefined
  useEffect(() => {
    if (!job || !out || revealed[job.id]) return
    const id = setTimeout(() => setRevealed((r) => ({ ...r, [job.id]: true })), 1700)
    return () => clearTimeout(id)
  }, [job, out, revealed])

  /* ---------------------------------------------------- photo deposee */

  useEffect(() => {
    const hasImage = (e: DragEvent) => Array.from(e.dataTransfer?.items ?? []).some((i) => i.kind === "file" && i.type.startsWith("image/"))
    const over = (e: DragEvent) => {
      if (!hasImage(e)) return
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      setDragging(false)
      const file = Array.from(e.dataTransfer?.files ?? []).find((f) => f.type.startsWith("image/"))
      if (!file) return
      e.preventDefault()
      void file.arrayBuffer().then((data) => {
        setPending((p) => {
          if (p) URL.revokeObjectURL(p.url)
          return { data, url: URL.createObjectURL(file) }
        })
        setText("")
      })
    }
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
    }
  }, [])

  const launch = useCallback(() => {
    if (!pending) return
    void window.jarvis.forgeCreate(pending.data, text.trim())
    URL.revokeObjectURL(pending.url)
    setPending(null)
  }, [pending, text])

  /* ---------------------------------------------------- rendu */

  const pct = job ? Math.round(job.progress * 100) : 0
  const isVideo = job?.result?.kind === "video" || (job?.mode === "video" && job.status !== "done")
  const now = Date.now()

  return (
    <>
      {dragging && (
        <div className="fg-drop" aria-hidden>
          <div className="fg-drop-ring" />
          <span>DEPOSEZ LA PHOTO : ATELIER DU PC FIXE</span>
        </div>
      )}

      {pending && (
        <div className="fg-ask" role="dialog" aria-label="Consigne pour l'atelier">
          <div className="fg-ask-panel">
            <div className="fg-head">
              <b>ATELIER · NOUVELLE PHOTO</b>
              <button type="button" onClick={() => setPending(null)} aria-label="Annuler">
                ×
              </button>
            </div>
            <img src={pending.url} alt="" className="fg-ask-img" />
            <form
              onSubmit={(e) => {
                e.preventDefault()
                launch()
              }}
            >
              <input
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Que dois-je en faire, monsieur ? (ex. : transforme-moi en licorne)"
              />
              <button type="submit">LANCER</button>
            </form>
          </div>
        </div>
      )}

      {job && !minimized && (
        <div className="fg-dock">
          <div className="fg-panel" data-state={job.status} data-video={isVideo ? "1" : undefined}>
            <div className="fg-head">
              <b>ATELIER · {MODES[job.mode]}</b>
              <span>PC FIXE · RTX 4080</span>
              <button type="button" onClick={() => setMinimized(true)} aria-label="Reduire">
                –
              </button>
              <button type="button" onClick={() => setShown(null)} aria-label="Fermer">
                ×
              </button>
            </div>

            <div className={`fg-stage${out && !revealed[job.id] ? " reveal" : ""}`}>
              {media[job.id]?.src ? <img className="fg-src" src={media[job.id]!.src} alt="" /> : <div className="fg-gridbg" />}
              {job.status !== "done" && (
                <>
                  <div className="fg-scan" />
                  <div className="fg-hex" aria-hidden>
                    <div>{HEX.concat(HEX).map((l, i) => <span key={i}>{l}</span>)}</div>
                  </div>
                  <svg className="fg-rings" viewBox="0 0 200 200" aria-hidden>
                    <g className="fg-r1">
                      <circle cx="100" cy="100" r="92" strokeDasharray="1 5" />
                      <path d="M100 8a92 92 0 0 1 79.7 46" className="gold" />
                      <path d="M100 192a92 92 0 0 1-79.7-46" className="gold" />
                    </g>
                    <g className="fg-r2">
                      <circle cx="100" cy="100" r="78" strokeDasharray="40 14" strokeWidth="2" opacity=".6" />
                    </g>
                    <g className="fg-r3">
                      <circle cx="100" cy="100" r="64" strokeDasharray="3 3" opacity=".45" />
                      <path d="M100 36v-8M100 172v-8M36 100h-8M172 100h-8" strokeWidth="2" />
                    </g>
                  </svg>
                  <div className="fg-pct">
                    {job.status === "queued" ? "··" : job.status === "error" ? "!" : pct}
                    {job.status === "running" && <small>%</small>}
                  </div>
                </>
              )}
              <i className="fg-corner tl" />
              <i className="fg-corner tr" />
              <i className="fg-corner bl" />
              <i className="fg-corner br" />
              {out &&
                (job.result?.kind === "video" ? (
                  <video className="fg-out" src={out} autoPlay loop muted controls playsInline />
                ) : (
                  <img className="fg-out" src={out} alt={job.label} />
                ))}
              {out && !revealed[job.id] && (
                <>
                  <div className="fg-cover" />
                  <div className="fg-flash" />
                </>
              )}
            </div>

            <div className="fg-label">« {job.label} »</div>
            <div className="fg-line">
              <span>
                {job.status === "queued"
                  ? job.ahead
                    ? `EN FILE D'ATTENTE · ${job.ahead} TRAVAIL(S) AVANT`
                    : "EN FILE D'ATTENTE"
                  : job.status === "error"
                    ? `ECHEC · ${job.error ?? ""}`
                    : job.status === "done"
                      ? "TERMINE"
                      : `${job.stage} · ${pct} %`}
              </span>
              <span>{clock((job.endedAt ?? now) - job.startedAt)}</span>
            </div>
            {job.status !== "done" && job.status !== "error" && (
              <div className="fg-bar">
                <i style={{ transform: `scaleX(${job.progress})` }} />
              </div>
            )}
            {job.status === "done" && (
              <div className="fg-actions">
                <button type="button" onClick={() => void window.jarvis.forgeSave(job.id)}>
                  ENREGISTRER SOUS
                </button>
                <button type="button" onClick={() => void window.jarvis.forgeReveal(job.id)}>
                  OUVRIR LE DOSSIER
                </button>
                {job.result?.kind === "image" && (
                  <button type="button" onClick={() => void window.jarvis.send(`Anime la creation ${job.id} en video`)}>
                    ANIMER
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {(minimized || (!job && active.length > 0)) && (active.length > 0 || job) && (
        <button
          type="button"
          className="fg-chip"
          onClick={() => {
            setMinimized(false)
            if (!job) setShown(active[active.length - 1]?.id ?? null)
          }}
        >
          <i />
          ATELIER {active.length ? `${Math.round((active[active.length - 1]!.progress ?? 0) * 100)} %` : job?.status === "done" ? "PRET" : ""}
        </button>
      )}
    </>
  )
}
