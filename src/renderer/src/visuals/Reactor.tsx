import { useEffect, useRef } from "react"
import * as THREE from "three"

const VERTEX = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`

const FRAGMENT = `
precision highp float;

varying vec2 vUv;
uniform float uTime;
uniform float uLevel;
uniform float uState;
uniform float uAspect;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float band(float x, float center, float width) {
  return smoothstep(width, 0.0, abs(x - center));
}

void main() {
  vec2 p = vUv - 0.5;
  p.x *= uAspect;

  float r = length(p);
  float ang = atan(p.y, p.x);
  float t = uTime;
  float lvl = clamp(uLevel, 0.0, 1.0);
  float motion = clamp(uState, 0.0, 3.0);

  vec3 cyan  = vec3(0.20, 0.90, 1.00);
  vec3 ice   = vec3(0.72, 0.98, 1.00);
  vec3 amber = vec3(1.00, 0.70, 0.34);
  vec3 accent = mix(cyan, amber, step(2.5, uState) * 0.5);

  vec3 col = vec3(0.0);

  // halo
  col += accent * exp(-r * 5.5) * (0.08 + 0.20 * lvl);

  // coeur
  col += mix(ice, vec3(1.0), 0.45) * exp(-r * 26.0) * (0.80 + 0.45 * lvl);

  // plasma interne (ripple sinusoïdal, bien moins coûteux qu'un bruit fractal)
  float ripple = sin(ang * 9.0 + t * 1.7) * 0.5 + sin(ang * 5.0 - t * 1.1) * 0.5;
  float plasma = smoothstep(0.105, 0.0, r + ripple * 0.011);
  col += accent * plasma * (0.30 + 0.60 * lvl);

  float speed = mix(0.10, 0.85, motion / 3.0);

  // anneau segmente contre-rotatif
  float dashA = step(0.42, fract(ang / 6.28318 * 48.0 - t * speed * 0.9));
  col += accent * band(r, 0.150, 0.011) * dashA * (0.50 + 0.85 * lvl);

  // anneau fin continu
  col += ice * band(r, 0.196, 0.0040) * 0.50;

  // anneau large segmente
  float dashC = step(0.55, fract(ang / 6.28318 * 12.0 + t * speed * 0.45));
  col += accent * band(r, 0.262, 0.019) * dashC * (0.26 + 0.42 * lvl);

  // graduations
  float ticks = step(0.80, fract(ang / 6.28318 * 120.0));
  col += accent * band(r, 0.308, 0.0055) * ticks * 0.42;

  // balayage rotatif
  float sweep = smoothstep(0.6, 0.0, abs(mod(ang - t * 0.9, 6.28318) - 3.14159));
  col += accent * sweep * band(r, 0.345, 0.085) * 0.22 * (0.35 + lvl);

  // onde de niveau
  float waveR = 0.372 + lvl * 0.055 + 0.006 * sin(t * 3.0);
  col += accent * band(r, waveR, 0.006) * (0.18 + 1.05 * lvl);

  // poussiere : hash cellulaire (pas de bruit fractal coûteux)
  float dust = hash(floor(p * 150.0) + floor(t * 5.0) * 0.137);
  col += accent * step(0.992, dust) * smoothstep(0.32, 0.44, r) * smoothstep(0.66, 0.44, r) * 0.42;

  // atténuation
  col *= smoothstep(0.92, 0.12, r);

  // scanlines
  col *= 0.93 + 0.07 * sin(vUv.y * 880.0);

  // compression douce
  col = col / (1.0 + col * 0.55);
  col = pow(col, vec3(0.88));

  gl_FragColor = vec4(col, 1.0);
}
`

export function Reactor({
  getLevel,
  state,
  paused = false
}: {
  getLevel: () => number
  state: number
  /** Mis en pause quand une fenêtre occupe l'écran : rend le CPU à la capture. */
  paused?: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    const element = host.current
    if (!element) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "high-performance" })
    } catch {
      element.dataset.failed = "1"
      return
    }

    // Le réacteur est un glow : on rend à basse résolution puis on upscale.
    // Diviser le buffer par ~3 économise énormément de GPU/CPU sur ce PC.
    renderer.setPixelRatio(0.42)
    renderer.setClearColor(0x000000, 0)
    element.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

    const uniforms = {
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uState: { value: 0 },
      uAspect: { value: 1 }
    }

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
    scene.add(mesh)

    const resize = () => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      renderer.setSize(width, height, false)
      uniforms.uAspect.value = width / height
    }
    resize()

    const observer = new ResizeObserver(resize)
    observer.observe(element)

    const clock = new THREE.Clock()
    let frame = 0
    let last = 0

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (document.hidden || pausedRef.current) return
      // 30 images/s seulement quand JARVIS parle, écoute ou travaille. Le bruit
      // ambiant du micro ne doit pas suffire : sinon le réacteur tourne en
      // permanence et sature le processeur graphique intégré.
      const busy = stateRef.current > 0 || uniforms.uLevel.value > 0.15
      if (now - last < (busy ? 34 : 500)) return
      last = now

      uniforms.uTime.value = clock.getElapsedTime()
      uniforms.uLevel.value += (getLevel() - uniforms.uLevel.value) * 0.16
      uniforms.uState.value += (stateRef.current - uniforms.uState.value) * 0.08
      renderer.render(scene, camera)
    }
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      material.dispose()
      mesh.geometry.dispose()
      renderer.dispose()
      if (renderer.domElement.parentElement === element) element.removeChild(renderer.domElement)
    }
  }, [getLevel])

  return <div ref={host} className="reactor" aria-hidden />
}
