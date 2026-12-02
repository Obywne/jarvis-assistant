import { describe, loadFace } from "./engine"

/**
 * Enregistre le visage de monsieur : une dizaine de secondes devant la
 * camera frontale, huit empreintes au maximum. Seules les empreintes partent
 * vers le processus principal, jamais l'image.
 */
export async function enrollFace(onProgress: (message: string) => void): Promise<string> {
  if (!(await loadFace())) return "La reconnaissance faciale n'a pas pu demarrer sur ce PC, monsieur."
  let stream: MediaStream
  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput")
    const front = cams.find((d) => /front|avant|5670|user/i.test(d.label)) ?? cams[0]
    stream = await navigator.mediaDevices.getUserMedia({ video: front ? { deviceId: front.deviceId, width: 1280, height: 720 } : true, audio: false })
  } catch (error) {
    return `Webcam inaccessible : ${error instanceof Error ? error.message : String(error)}.`
  }
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  await video.play().catch(() => {})

  const descriptors: number[][] = []
  const until = Date.now() + 15_000
  try {
    onProgress("Regardez la camera, monsieur, et tournez tres legerement la tete.")
    while (Date.now() < until && descriptors.length < 8) {
      await new Promise((resolve) => setTimeout(resolve, 600))
      const face = await describe(video).catch(() => null)
      if (face) {
        descriptors.push(Array.from(face))
        onProgress(`Analyse du visage : ${descriptors.length} sur 8.`)
      }
    }
  } finally {
    stream.getTracks().forEach((t) => t.stop())
  }
  return window.jarvis.faceSave(descriptors)
}
