/**
 * Modes / scenes : presets qui configurent l'environnement d'un coup.
 *
 * "Jarvis, mode travail" -> ouvre les apps de travail, volume a 30 %.
 * "Jarvis, mode repos"   -> ferme tout, baisse la luminosite.
 */
import { execFile } from "node:child_process"
import { fr } from "./fr"

export type Scene = {
  id: string
  label: string
  description: string
  actions: SceneAction[]
}

type SceneAction =
  | { type: "launch"; exe: string }
  | { type: "close"; process: string }
  | { type: "volume"; level: number }
  | { type: "shell"; command: string }

function shell(command: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "cmd.exe",
      ["/d", "/s", "/c", command],
      { timeout: 10_000, windowsHide: true, encoding: "utf8" },
      (_error, stdout) => resolve(String(stdout ?? "").trim())
    )
  })
}

async function setVolume(level: number): Promise<void> {
  // Methode via nircmd si dispo, sinon via SendKeys
  const pct = Math.max(0, Math.min(100, Math.round(level)))
  const ps = `
$w = New-Object -ComObject WScript.Shell
# Mute puis regle
1..50 | ForEach-Object { $w.SendKeys([char]174) }
$steps = [math]::Round(${pct} / 2)
1..$steps | ForEach-Object { $w.SendKeys([char]175) }
`
  await shell(`powershell.exe -NoProfile -Command "${ps.replace(/"/g, '\\"').replace(/\n/g, '; ')}"`)
}

async function runAction(action: SceneAction): Promise<string> {
  switch (action.type) {
    case "launch":
      await shell(`start "" "${action.exe}"`)
      return `Lance ${action.exe}`
    case "close":
      await shell(`taskkill /IM "${action.process}" /F 2>nul`)
      return `Ferme ${action.process}`
    case "volume":
      await setVolume(action.level)
      return `Volume a ${action.level} %`
    case "shell":
      await shell(action.command)
      return `Execute : ${action.command}`
  }
}

export const SCENES: Scene[] = [
  {
    id: "travail",
    label: "MODE TRAVAIL",
    description: "Ouvre les outils de developpement, volume bas.",
    actions: [
      { type: "launch", exe: "code" },
      { type: "launch", exe: "chrome" },
      { type: "volume", level: 20 }
    ]
  },
  {
    id: "repos",
    label: "MODE REPOS",
    description: "Ferme les outils de travail, baisse la luminosite.",
    actions: [
      { type: "close", process: "code.exe" },
      { type: "volume", level: 40 },
      { type: "shell", command: "powershell.exe -NoProfile -Command \"(Get-WmiObject -Namespace root\\WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,40)\"" }
    ]
  },
  {
    id: "gaming",
    label: "MODE GAMING",
    description: "Ferme les apps legeres, volume a fond, performances max.",
    actions: [
      { type: "close", process: "code.exe" },
      { type: "close", process: "Teams.exe" },
      { type: "volume", level: 80 },
      { type: "shell", command: "powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c" }
    ]
  },
  {
    id: "nuit",
    label: "MODE NUIT",
    description: "Luminosite minimale, volume coupe.",
    actions: [
      { type: "volume", level: 5 },
      { type: "shell", command: "powershell.exe -NoProfile -Command \"(Get-WmiObject -Namespace root\\WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,10)\"" }
    ]
  },
  {
    id: "presentation",
    label: "MODE PRESENTATION",
    description: "Luminosite max, volume moyen, ferme les distractions.",
    actions: [
      { type: "close", process: "Spotify.exe" },
      { type: "close", process: "Discord.exe" },
      { type: "volume", level: 50 },
      { type: "shell", command: "powershell.exe -NoProfile -Command \"(Get-WmiObject -Namespace root\\WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,100)\"" }
    ]
  }
]

const MODE = fr(/\b(?:mode|sc[eè]ne|profil|activ[ée])\s+(travail|repos|gaming|jeu|nuit|pr[ée]sentation)\b/i)

export function parseScene(text: string): Scene | null {
  const match = MODE.exec(text)
  if (!match) return null
  let id = match[1].toLowerCase()
  if (id === "jeu") id = "gaming"
  if (id === "presentation") id = "presentation"
  return SCENES.find((s) => s.id === id) ?? null
}

export async function activateScene(scene: Scene): Promise<string[]> {
  const results: string[] = []
  for (const action of scene.actions) {
    try {
      results.push(await runAction(action))
    } catch (error) {
      results.push(`Echec : ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return results
}
