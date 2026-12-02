import * as faceapi from "@vladmandic/face-api"

/**
 * Analyse de visage dans l'interface, 100 % locale. Les modeles arrivent du
 * processus principal (un fichier local ne peut pas toujours etre lu par fetch).
 */
let ready: Promise<boolean> | null = null

async function loadNet(name: string, net: { loadFromWeightMap: (map: faceapi.tf.NamedTensorMap) => void }) {
  const model = await window.jarvis.faceModel(name)
  if (!model) throw new Error(`modele ${name} introuvable`)
  const manifest = model.manifest as { weights: Parameters<typeof faceapi.tf.io.decodeWeights>[1] }[]
  net.loadFromWeightMap(faceapi.tf.io.decodeWeights(model.bin, manifest[0].weights))
}

export function loadFace(): Promise<boolean> {
  ready ??= (async () => {
    try {
      // Presents dans le tfjs embarque, absents de ses declarations de types.
      const tf = faceapi.tf as unknown as { setBackend(name: string): Promise<boolean>; ready(): Promise<void> }
      await tf.setBackend("webgl").catch(() => tf.setBackend("cpu"))
      await tf.ready()
      await loadNet("tiny_face_detector", faceapi.nets.tinyFaceDetector)
      await loadNet("face_landmark_68_tiny", faceapi.nets.faceLandmark68TinyNet)
      await loadNet("face_recognition", faceapi.nets.faceRecognitionNet)
      return true
    } catch (error) {
      console.warn("[jarvis] reconnaissance faciale indisponible :", error)
      ready = null
      return false
    }
  })()
  return ready
}

const OPTIONS = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })

/** Empreinte du visage le plus net de l'image, ou null s'il n'y a personne. */
export async function describe(source: HTMLVideoElement | HTMLCanvasElement): Promise<Float32Array | null> {
  if (!(await loadFace())) return null
  const result = await faceapi.detectSingleFace(source, OPTIONS()).withFaceLandmarks(true).withFaceDescriptor()
  return result?.descriptor ?? null
}

/** Distance au visage enregistre le plus proche (plus c'est bas, plus c'est ressemblant). */
export function distance(descriptor: Float32Array, known: number[][]): number {
  return Math.min(...known.map((k) => faceapi.euclideanDistance(descriptor, k)))
}

/** Seuil de reconnaissance : 0,5 est la valeur conseillee pour ce modele. */
export const MATCH = 0.5
