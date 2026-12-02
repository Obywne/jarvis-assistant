import { app } from "electron"
import { autoUpdater } from "electron-updater"

/**
 * Mise a jour automatique de JARVIS, depuis les versions publiees sur GitHub.
 *
 * JARVIS verifie au demarrage puis toutes les six heures. Une nouvelle version
 * est telechargee en fond (son empreinte est verifiee), puis installee a la
 * prochaine fermeture, ou tout de suite a la demande (« Jarvis, installe la
 * mise a jour »). Rien a faire pour l'utilisateur.
 *
 * Sans effet en developpement, en version portable (rien n'est installe), et
 * tant que les versions ne sont pas publiques : l'echec est alors silencieux.
 */

type State = { version: string | null; ready: boolean; checkedAt: number }
const state: State = { version: null, ready: false, checkedAt: 0 }
let started = false

/** La mise a jour automatique s'applique-t-elle a cette execution ? */
function enabled(): boolean {
  return app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE && process.env.JARVIS_NO_UPDATE !== "1"
}

function check(): void {
  state.checkedAt = Date.now()
  void autoUpdater.checkForUpdates().catch(() => {})
}

/** Lance la surveillance des mises a jour. `notify` : message montre a l'utilisateur. */
export function startUpdater(notify: (message: string) => void): void {
  if (started || !enabled()) return
  started = true
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on("update-available", (info) => {
    state.version = info.version
    notify(`Mise à jour ${info.version} disponible : téléchargement en cours.`)
  })
  autoUpdater.on("update-downloaded", (info) => {
    state.version = info.version
    state.ready = true
    notify(`Mise à jour ${info.version} prête. Elle s'installera à la prochaine fermeture, ou dites : « Jarvis, installe la mise à jour ».`)
  })
  // Hors ligne, ou versions pas encore publiques : on reessaiera, sans deranger.
  autoUpdater.on("error", () => {})
  setTimeout(check, 30_000)
  setInterval(check, 6 * 3600_000)
}

/** Ou en est la mise a jour, en une phrase. */
export function updateStatus(): string {
  if (!enabled()) return `JARVIS ${app.getVersion()}. Mise à jour automatique inactive sur cette exécution (version portable ou de développement).`
  if (state.ready) return `JARVIS ${app.getVersion()}. La version ${state.version} est téléchargée et prête à être installée.`
  if (state.version) return `JARVIS ${app.getVersion()}. La version ${state.version} est en cours de téléchargement.`
  return `JARVIS ${app.getVersion()}, à jour d'après la dernière vérification.`
}

/** Verifie tout de suite. */
export function checkNow(): void {
  if (enabled()) check()
}

/** Installe la version telechargee et relance JARVIS. Faux s'il n'y en a pas. */
export function installUpdate(): boolean {
  if (!enabled() || !state.ready) return false
  setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500)
  return true
}
