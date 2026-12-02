import { useEffect } from "react"
import { MATCH, describe, distance, loadFace } from "../face/engine"

const W = 64
const H = 48
const GRACE_MS = 20_000

/**
 * Guetteur invisible : compare les images de la webcam toutes les secondes.
 * Un changement net sur deux images de suite declenche une photo, transmise au
 * processus principal qui l'envoie sur l'iPhone.
 */
export function SentinelWatcher({ active, onState }: { active: boolean; onState: (message: string, error: boolean) => void }) {
  useEffect(() => {
    if (!active) return
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setInterval> | null = null
    let stopped = false

    const start = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        const cams = devices.filter((d) => d.kind === "videoinput")
        const front = cams.find((d) => /front|avant|5670|user/i.test(d.label)) ?? cams[0]
        stream = await navigator.mediaDevices.getUserMedia({
          video: front ? { deviceId: front.deviceId, width: 1280, height: 720 } : { width: 1280, height: 720 },
          audio: false
        })
      } catch (error) {
        onState(`Sentinelle : webcam inaccessible (${error instanceof Error ? error.message : String(error)}).`, true)
        return
      }
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const video = document.createElement("video")
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play().catch(() => {})

      // Visage de monsieur, s'il a ete enregistre : il desarme la sentinelle au lieu de l'alerter.
      const known = await window.jarvis.faceLoad().catch(() => null)
      if (known) void loadFace()
      let checking = false

      const small = document.createElement("canvas")
      small.width = W
      small.height = H
      const sctx = small.getContext("2d", { willReadFrequently: true })!
      const armedAt = Date.now()
      let previous: Uint8ClampedArray | null = null
      let hits = 0

      timer = setInterval(() => {
        if (!video.videoWidth) return
        sctx.drawImage(video, 0, 0, W, H)
        const pixels = sctx.getImageData(0, 0, W, H).data
        const gray = new Uint8ClampedArray(W * H)
        for (let i = 0; i < W * H; i++) gray[i] = (pixels[i * 4] * 3 + pixels[i * 4 + 1] * 6 + pixels[i * 4 + 2]) / 10
        if (previous && Date.now() - armedAt > GRACE_MS) {
          let changed = 0
          for (let i = 0; i < gray.length; i++) if (Math.abs(gray[i] - previous[i]) > 28) changed++
          hits = changed > gray.length * 0.08 ? hits + 1 : 0
          if (hits >= 2 && !checking) {
            hits = 0
            checking = true
            const big = document.createElement("canvas")
            big.width = video.videoWidth
            big.height = video.videoHeight
            big.getContext("2d")!.drawImage(video, 0, 0)
            void (async () => {
              let note: string | undefined
              const face = await describe(big).catch(() => null)
              if (face && known) {
                if (distance(face, known) < MATCH) {
                  await window.jarvis.faceWelcome()
                  checking = false
                  return
                }
                note = "Visage inconnu."
              } else if (face) {
                note = "Un visage est visible."
              }
              big.toBlob(
                (blob) => {
                  if (blob) void blob.arrayBuffer().then((buffer) => window.jarvis.sentinelShot(buffer, note))
                  checking = false
                },
                "image/jpeg",
                0.8
              )
            })()
          }
        }
        previous = gray
      }, 1000)
    }

    void start()
    return () => {
      stopped = true
      if (timer) clearInterval(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [active])

  return null
}
