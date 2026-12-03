import { resolve } from "node:path"
import { defineConfig, externalizeDepsPlugin } from "electron-vite"
import react from "@vitejs/plugin-react"

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          // L'interface principale (HUD React) et la page de premiere
          // installation (autonome, sans React), toutes deux dans out/renderer.
          index: resolve(__dirname, "src/renderer/index.html"),
          setup: resolve(__dirname, "src/renderer/setup.html"),
          // Fenetre d'accompagnement de l'acces a distance (autonome elle aussi).
          access: resolve(__dirname, "src/renderer/access.html"),
          // Fenetre « Ma voix » : reglage guide de la voix.
          voice: resolve(__dirname, "src/renderer/voice.html")
        }
      }
    }
  }
})
