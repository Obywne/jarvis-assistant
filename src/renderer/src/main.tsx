import { createRoot } from "react-dom/client"
import { App } from "./App"
import "@fontsource/rajdhani/500.css"
import "@fontsource/rajdhani/600.css"
import "@fontsource/rajdhani/700.css"
import "@fontsource/share-tech-mono/400.css"
import "./styles.css"
import "./holo.css"
import "./forge.css"

// L'habillage holographique sature le processeur graphique intégré quand il est
// redessiné soixante fois par seconde. Trente images suffisent largement à l'œil
// et divisent par deux la charge, sans toucher au rendu lui-même.
const nativeRaf = window.requestAnimationFrame.bind(window)
let lastPaint = 0
window.requestAnimationFrame = ((callback: FrameRequestCallback) =>
  nativeRaf((time) => {
    if (time - lastPaint >= 1000 / 30) {
      lastPaint = time
      callback(time)
      return
    }
    nativeRaf(function wait(next: number) {
      if (next - lastPaint >= 1000 / 30) {
        lastPaint = next
        callback(next)
      } else {
        nativeRaf(wait)
      }
    })
  })) as typeof window.requestAnimationFrame

// Les animations CSS tournent à la cadence de l'écran, sans passer par
// requestAnimationFrame : on les fige quand JARVIS est au repos (rien à dire,
// aucune souris ni touche depuis 15 s). Dès qu'il se passe quelque chose, tout reprend.
let calmTimer: number | undefined
let busy = false
const wake = () => {
  document.documentElement.classList.remove("calm")
  window.clearTimeout(calmTimer)
  calmTimer = window.setTimeout(() => {
    if (!busy) document.documentElement.classList.add("calm")
  }, 15_000)
}
for (const name of ["mousemove", "mousedown", "keydown", "wheel", "touchstart"]) {
  window.addEventListener(name, wake, { passive: true })
}
window.jarvis.onEvent((event) => {
  if (event.type === "state") busy = event.status !== "idle"
  if (event.type !== "metrics") wake()
})
wake()

createRoot(document.getElementById("root")!).render(<App />)
