import type { JarvisEvent } from "../shared/types"
import type { Alarms } from "./alarms"
import { briefing } from "./briefing"
import { agentLaunch, remoteExec, remoteLaunch, remoteStatus, sleepHost, waitOnline, wakeHost, gameName } from "./remote"
import { SCENES, activateScene } from "./scenes"
import type { Sentinel } from "./sentinel"
import { fr } from "./fr"

/**
 * Protocoles : une phrase, toute une sequence. Chaque etape est annoncee et
 * son resultat rapporte ; une etape qui echoue n'arrete pas les suivantes.
 */
export type ProtocolName = "soiree" | "dodo" | "depart" | "retour" | "deco"

/** « Jarvis je déco » : agit exclusivement sur le PC FIX, jamais sur ce PC. */
export const DECO = fr(/\bje\s+d[ée]co(?:nnecte)?\b/i)

const onFix = async (script: string): Promise<string> => {
  const result = await remoteExec(script)
  if (result.code !== 0) throw new Error(result.output)
  return result.output
}

const KILL_DISCORD = `
$p = Get-Process | Where-Object { $_.Name -match '^(Discord|DiscordPTB|DiscordCanary|DiscordSystemHelper|Update)$' -and ($_.Name -ne 'Update' -or $_.Path -match 'Discord') }
if (-not $p) { 'Discord n''etait pas lance'; return }
$p | Stop-Process -Force -ErrorAction SilentlyContinue
'Discord ferme completement'
`

const MUTE_SOUND = `
Add-Type -TypeDefinition @"
using System;using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume{int a();int b();int c();int d();int e();int f();int g();int h();int i();int j();int k();int SetMute([MarshalAs(UnmanagedType.Bool)]bool m,Guid g);int GetMute(out bool m);}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice{int Activate(ref Guid id,int ctx,IntPtr p,[MarshalAs(UnmanagedType.IUnknown)]out object o);}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator{int f();int GetDefaultAudioEndpoint(int df,int r,out IMMDevice d);}
[ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]class MMDevEnum{}
public class JarvisMute{
 public static bool Mute(){var e=(IMMDeviceEnumerator)new MMDevEnum();IMMDevice d;e.GetDefaultAudioEndpoint(0,1,out d);var g=typeof(IAudioEndpointVolume).GUID;object o;d.Activate(ref g,23,IntPtr.Zero,out o);var v=(IAudioEndpointVolume)o;v.SetMute(true,Guid.Empty);bool m;v.GetMute(out m);return m;}
}
"@
if ([JarvisMute]::Mute()) { 'son coupe' } else { 'coupure non confirmee' }
`

export const PROTOCOL = fr(/\bprotocole\s+(soir[ée]e|gaming|jeu|dodo|nuit|coucher|d[ée]part|absence|retour|maison)\b/i)
export const LIST_PROTOCOLS = fr(/\b(?:quels?|liste|mes)\b.{0,15}\bprotocoles?\b/i)

export function protocolOf(word: string): ProtocolName {
  const w = word.toLowerCase()
  if (/soir|gaming|jeu/.test(w)) return "soiree"
  if (/dodo|nuit|coucher/.test(w)) return "dodo"
  if (/d[ée]part|absence/.test(w)) return "depart"
  return "retour"
}

export const PROTOCOL_HELP = [
  "Protocole soirée : allume le PC fixe, lance Discord et Call of Duty.",
  "Protocole dodo : met le PC fixe en veille, ambiance nuit, notifications en sourdine jusqu'au réveil, sentinelle sur ce PC.",
  "Protocole départ : sentinelle partout et PC fixe en veille.",
  "Protocole retour : sentinelle désactivée et briefing."
]

type Deps = {
  emit: (event: JarvisEvent) => void
  sentinel: Sentinel | null
  alarms: Alarms | null
  snooze: (minutes: number) => string
}

export async function runProtocol(name: ProtocolName, deps: Deps): Promise<{ speech: string; steps: string[] }> {
  const steps: string[] = []
  const say = (text: string) => deps.emit({ type: "ack", text })
  const step = async (label: string, action: () => Promise<string>) => {
    try {
      steps.push(`${label} : ${await action()}`)
    } catch (error) {
      steps.push(`${label} : échec (${error instanceof Error ? error.message : String(error)})`)
    }
  }

  if (name === "deco") {
    say("Déconnexion du PC fixe en cours, monsieur.")
    await step("Discord (PC fixe)", () => onFix(KILL_DISCORD))
    await step("ZCode (PC fixe)", async () => {
      const result = await remoteLaunch("ZCode")
      if (result.code !== 0) throw new Error(result.output)
      return "ouvert à l'écran"
    })
    await step("Son (PC fixe)", () => onFix(MUTE_SOUND))
    const failed = steps.some((s) => /échec|non confirm/.test(s))
    return {
      speech: failed
        ? "Déconnexion du PC fixe faite, monsieur, avec une réserve : une étape a échoué, le détail est à l'écran."
        : "Voilà, monsieur : sur le PC fixe, Discord est fermé, ZCode ouvert et le son coupé.",
      steps
    }
  }

  if (name === "soiree") {
    say("Protocole soirée engagé, monsieur.")
    await step("PC fixe", async () => {
      if (await remoteStatus()) return "déjà allumé"
      await wakeHost()
      return (await waitOnline(120_000)) ? "réveillé" : "ne répond pas (éteint plutôt qu'en veille ?)"
    })
    // Laisse a l'agent le temps de demarrer apres un reveil.
    for (let i = 0; i < 10 && !(await remoteStatus()); i++) await new Promise((r) => setTimeout(r, 3000))
    await step("Discord", async () => (await agentLaunch("Discord")) ?? "agent injoignable")
    await step("Call of Duty", async () => (await agentLaunch("Call of Duty")) ?? "agent injoignable")
    return { speech: "Protocole soirée en place, monsieur. Le mode jeu s'activera dès le lancement de la partie. Bonne chasse.", steps }
  }

  if (name === "dodo") {
    say("Protocole dodo engagé, monsieur.")
    await step("PC fixe", async () => {
      const status = await remoteStatus()
      if (!status) return "déjà éteint ou en veille"
      if (status.gaming) return `laissé allumé : partie de ${gameName(status.game)} en cours`
      const result = await sleepHost()
      return result.code === 0 ? "mis en veille" : "mise en veille impossible"
    })
    await step("Ambiance", async () => {
      const scene = SCENES.find((s) => s.id === "nuit")
      if (!scene) return "mode nuit introuvable"
      await activateScene(scene)
      return "luminosité et volume baissés"
    })
    const wake = deps.alarms
      ?.list()
      .filter((a) => a.at > Date.now())
      .sort((a, b) => a.at - b.at)[0]
    const until = wake ? Math.round((wake.at - Date.now()) / 60_000) : 8 * 60
    await step("Notifications", async () => deps.snooze(until))
    await step("Réveil", async () =>
      wake ? `${wake.label}, ${new Date(wake.at).toLocaleString("fr-FR", { weekday: "long", hour: "2-digit", minute: "2-digit" })}` : "aucun réveil programmé"
    )
    await step("Sentinelle", async () => (deps.sentinel ? deps.sentinel.arm("local") : "indisponible"))
    const wakeText = wake ? ` Réveil ${new Date(wake.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")}.` : " Aucun réveil n'est programmé."
    return { speech: `Bonne nuit, monsieur.${wakeText} Je veille.`, steps }
  }

  if (name === "depart") {
    say("Protocole départ engagé, monsieur.")
    await step("Sentinelle", async () => (deps.sentinel ? deps.sentinel.arm("all") : "indisponible"))
    await step("PC fixe", async () => {
      const status = await remoteStatus()
      if (!status) return "déjà éteint ou en veille"
      if (status.gaming) return "laissé allumé : une partie est en cours"
      return (await sleepHost()).code === 0 ? "mis en veille" : "mise en veille impossible"
    })
    return { speech: "Tout est sécurisé, monsieur. Je vous préviens au moindre mouvement. Bonne route.", steps }
  }

  say("Protocole retour engagé. Bon retour, monsieur.")
  await step("Sentinelle", async () => (deps.sentinel ? deps.sentinel.disarm() : "indisponible"))
  const brief = await briefing().catch(() => null)
  if (brief) deps.emit({ type: "panel_show", panel: brief.panel })
  return { speech: brief?.speech ?? "Bon retour, monsieur.", steps }
}
