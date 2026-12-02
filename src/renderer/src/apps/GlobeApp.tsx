import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import type { GlobePlace } from "../../../shared/types"
import type { GlobeSeed } from "./types"

const LAND_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json"
const LAND_CACHE = "jarvis-land-110m"

const CITIES: [number, number][] = [
  [48.86, 2.35], [43.30, 5.37], [51.51, -0.13], [40.71, -74.01], [34.05, -118.24], [35.68, 139.69],
  [-33.87, 151.21], [-22.91, -43.17], [30.04, 31.24], [55.76, 37.62], [39.9, 116.4], [25.2, 55.27],
  [19.08, 72.88], [-33.92, 18.42], [19.43, -99.13], [43.65, -79.38], [1.35, 103.82], [-34.6, -58.38],
  [6.52, 3.38], [64.15, -21.94], [22.32, 114.17], [37.57, 126.98], [41.01, 28.98], [37.77, -122.42],
  [-1.29, 36.82], [52.52, 13.4], [40.42, -3.7], [41.9, 12.5], [59.33, 18.07], [-37.81, 144.96]
]

type Topology = {
  transform?: { scale: [number, number]; translate: [number, number] }
  arcs: number[][][]
}

function toVec(lat: number, lon: number, r: number): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180
  const theta = ((lon + 180) * Math.PI) / 180
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta)
  )
}

/** Les arcs TopoJSON sont les contours eux-memes : inutile de reconstruire les polygones. */
function landGeometry(topo: Topology, r: number): THREE.BufferGeometry {
  const [sx, sy] = topo.transform?.scale ?? [1, 1]
  const [tx, ty] = topo.transform?.translate ?? [0, 0]
  const delta = Boolean(topo.transform)
  const positions: number[] = []
  for (const arc of topo.arcs) {
    let x = 0
    let y = 0
    let prev: THREE.Vector3 | null = null
    for (const point of arc) {
      if (delta) {
        x += point[0]
        y += point[1]
      } else {
        x = point[0]
        y = point[1]
      }
      const v = toVec(y * sy + ty, x * sx + tx, r)
      if (prev) positions.push(prev.x, prev.y, prev.z, v.x, v.y, v.z)
      prev = v
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  return geometry
}

function graticule(r: number): THREE.BufferGeometry {
  const positions: number[] = []
  const push = (a: THREE.Vector3, b: THREE.Vector3) => positions.push(a.x, a.y, a.z, b.x, b.y, b.z)
  for (let lat = -75; lat <= 75; lat += 15) {
    for (let lon = -180; lon < 180; lon += 3) push(toVec(lat, lon, r), toVec(lat, lon + 3, r))
  }
  for (let lon = -180; lon < 180; lon += 15) {
    for (let lat = -90; lat < 90; lat += 3) push(toVec(lat, lon, r), toVec(lat + 3, lon, r))
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  return geometry
}

const GLOW_VERTEX = `
varying vec3 vNormal;
void main() {
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
const GLOW_FRAGMENT = `
varying vec3 vNormal;
void main() {
  float i = pow(0.72 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.4);
  gl_FragColor = vec4(0.21, 0.91, 1.0, 1.0) * i * 0.55;
}
`

type Api = { focus: (place: GlobePlace) => void }

export function GlobeApp({ seed }: { seed: GlobeSeed | null }) {
  const host = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLDivElement>(null)
  const api = useRef<Api | null>(null)
  const [place, setPlace] = useState<GlobePlace | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [status, setStatus] = useState("")

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const container = host.current
    if (!container) return
    let disposed = false

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50)
    camera.position.set(0, 0, 3.2)

    const globe = new THREE.Group()
    scene.add(globe)

    globe.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.995, 64, 48),
        new THREE.MeshBasicMaterial({ color: 0x02121c, transparent: true, opacity: 0.94 })
      )
    )
    globe.add(
      new THREE.LineSegments(
        graticule(1.001),
        new THREE.LineBasicMaterial({ color: 0x35e8ff, transparent: true, opacity: 0.12 })
      )
    )

    const landMaterial = new THREE.LineBasicMaterial({ color: 0x35e8ff, transparent: true, opacity: 0.75 })
    const addLand = (topo: Topology) => {
      if (!disposed) globe.add(new THREE.LineSegments(landGeometry(topo, 1.002), landMaterial))
    }
    let cached: string | null = null
    try {
      cached = localStorage.getItem(LAND_CACHE)
    } catch {
      cached = null
    }
    if (cached) {
      try {
        addLand(JSON.parse(cached))
      } catch {
        cached = null
      }
    }
    if (!cached) {
      fetch(LAND_URL)
        .then((res) => res.text())
        .then((text) => {
          addLand(JSON.parse(text))
          try {
            localStorage.setItem(LAND_CACHE, text)
          } catch {
            /* cache facultatif */
          }
        })
        .catch(() => setStatus("Contours des continents indisponibles (hors ligne)."))
    }

    const cityPositions: number[] = []
    for (const [lat, lon] of CITIES) {
      const v = toVec(lat, lon, 1.004)
      cityPositions.push(v.x, v.y, v.z)
    }
    const cityGeometry = new THREE.BufferGeometry()
    cityGeometry.setAttribute("position", new THREE.Float32BufferAttribute(cityPositions, 3))
    globe.add(
      new THREE.Points(
        cityGeometry,
        new THREE.PointsMaterial({ color: 0xb8f6ff, size: 0.022, transparent: true, opacity: 0.85 })
      )
    )

    scene.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(1.14, 64, 48),
        new THREE.ShaderMaterial({
          vertexShader: GLOW_VERTEX,
          fragmentShader: GLOW_FRAGMENT,
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false
        })
      )
    )

    const marker = new THREE.Group()
    marker.visible = false
    const gold = 0xffc75a
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.03, 0.04, 40),
      new THREE.MeshBasicMaterial({ color: gold, transparent: true, side: THREE.DoubleSide })
    )
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.012, 20), new THREE.MeshBasicMaterial({ color: gold, side: THREE.DoubleSide }))
    const beamGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0.28)])
    const beam = new THREE.Line(beamGeometry, new THREE.LineBasicMaterial({ color: gold, transparent: true, opacity: 0.8 }))
    marker.add(ring, dot, beam)
    globe.add(marker)

    const rotation = { x: 0.35, y: 0 }
    const target = { x: 0.35, y: 0 }
    let focused = false
    let dragging = false
    let idleUntil = 0
    let last = { x: 0, y: 0 }

    const focus = (p: GlobePlace) => {
      const v = toVec(p.lat, p.lon, 1.003)
      marker.position.copy(v)
      marker.lookAt(v.clone().multiplyScalar(2))
      marker.visible = true
      let y = -Math.atan2(v.x, v.z)
      while (y - rotation.y > Math.PI) y -= Math.PI * 2
      while (y - rotation.y < -Math.PI) y += Math.PI * 2
      target.y = y
      target.x = (p.lat * Math.PI) / 180
      focused = true
      camera.position.z = Math.min(camera.position.z, 2.6)
      if (label.current) label.current.textContent = p.name.toUpperCase()
    }
    api.current = { focus }

    const onDown = (event: PointerEvent) => {
      dragging = true
      last = { x: event.clientX, y: event.clientY }
      renderer.domElement.setPointerCapture(event.pointerId)
    }
    const onMove = (event: PointerEvent) => {
      if (!dragging) return
      target.y += (event.clientX - last.x) * 0.006
      target.x = Math.max(-1.4, Math.min(1.4, target.x + (event.clientY - last.y) * 0.006))
      last = { x: event.clientX, y: event.clientY }
      idleUntil = performance.now() + 5000
    }
    const onUp = () => {
      dragging = false
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      camera.position.z = Math.max(1.6, Math.min(4.2, camera.position.z + event.deltaY * 0.0015))
    }
    renderer.domElement.addEventListener("pointerdown", onDown)
    renderer.domElement.addEventListener("pointermove", onMove)
    renderer.domElement.addEventListener("pointerup", onUp)
    renderer.domElement.addEventListener("pointercancel", onUp)
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false })

    const resize = () => {
      const w = Math.max(1, container.clientWidth)
      const h = Math.max(1, container.clientHeight)
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = "100%"
      renderer.domElement.style.height = "100%"
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()

    const world = new THREE.Vector3()
    const toCamera = new THREE.Vector3()
    let frame = 0
    const loop = (time: number) => {
      frame = requestAnimationFrame(loop)
      if (!focused && !dragging && time > idleUntil) target.y += 0.0016
      rotation.x += (target.x - rotation.x) * 0.06
      rotation.y += (target.y - rotation.y) * 0.06
      globe.rotation.set(rotation.x, rotation.y, 0)

      if (marker.visible) {
        const pulse = 1 + 0.6 * ((time / 900) % 1)
        ring.scale.setScalar(pulse)
        ;(ring.material as THREE.MeshBasicMaterial).opacity = 1 - ((time / 900) % 1) * 0.8

        if (label.current) {
          marker.getWorldPosition(world)
          toCamera.copy(camera.position).sub(world)
          const facing = world.clone().normalize().dot(toCamera.normalize()) > 0.15
          const screen = world.clone().project(camera)
          label.current.style.opacity = facing ? "1" : "0"
          label.current.style.transform = `translate(${((screen.x + 1) / 2) * container.clientWidth + 14}px, ${((1 - screen.y) / 2) * container.clientHeight - 30}px)`
        }
      }
      renderer.render(scene, camera)
    }
    frame = requestAnimationFrame(loop)

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      renderer.domElement.removeEventListener("wheel", onWheel)
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh
        mesh.geometry?.dispose()
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(material)) material.forEach((m) => m.dispose())
        else material?.dispose()
      })
      renderer.dispose()
      renderer.domElement.remove()
      api.current = null
    }
  }, [])

  useEffect(() => {
    if (!seed) return
    setPlace(seed.place)
    api.current?.focus(seed.place)
  }, [seed?.id])

  let localTime = ""
  if (place?.timezone) {
    try {
      localTime = new Intl.DateTimeFormat("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZone: place.timezone
      }).format(new Date(now))
    } catch {
      localTime = ""
    }
  }

  return (
    <div className="globe-app">
      <div className="globe-canvas" ref={host} />
      <div className="globe-label" ref={label} />
      {place ? (
        <div className="globe-card">
          <div className="globe-card-name">{place.name.toUpperCase()}</div>
          <div className="globe-card-sub">{[place.region, place.country].filter(Boolean).join(", ")}</div>
          {localTime && <div className="globe-card-time">{localTime}</div>}
          {place.temp !== undefined && (
            <div className="globe-card-meteo">
              {place.temp} C · {place.condition}
            </div>
          )}
          <div className="globe-card-coords">
            {Math.abs(place.lat).toFixed(2)}° {place.lat >= 0 ? "N" : "S"} · {Math.abs(place.lon).toFixed(2)}°{" "}
            {place.lon >= 0 ? "E" : "O"}
          </div>
        </div>
      ) : (
        <div className="globe-hint">Demandez : « Jarvis, montre-moi Tokyo »</div>
      )}
      {status && <div className="globe-status">{status}</div>}
    </div>
  )
}
