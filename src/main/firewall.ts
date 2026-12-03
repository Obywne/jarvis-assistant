import { execFile } from "node:child_process"

/**
 * Pare-feu de Windows : sans regle, il bloque en silence toute connexion
 * entrante, et un autre poste de la maison ne peut pas joindre JARVIS.
 *
 * JARVIS ne touche au pare-feu qu'au moment ou l'utilisateur ouvre un acces
 * (appairage, acces a distance, connecteur), et le plus etroitement possible :
 * une regle pour CE programme, sur ses seuls ports, et seulement pour les
 * appareils du meme reseau local (Windows classe souvent le Wi-Fi de la maison
 * en « Public » : on ne se fie donc pas a ce classement, mais a l'adresse de
 * l'appareil). Windows demande une confirmation a l'utilisateur : rien n'est
 * ouvert dans son dos.
 */

export type FirewallUse = {
  /** Nom de la regle, visible dans le pare-feu de Windows. */
  name: string
  tcp: number[]
  udp?: number[]
  /**
   * Ports ouverts aux seuls appareils du reseau prive Tailscale (adresses
   * 100.64.0.0/10). Regle a part : Windows classe souvent l'interface de
   * Tailscale en « reseau public », ou la regle des reseaux prives ne joue pas.
   */
  tailscale?: number[]
}

function ps(script: string, timeout: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout },
      (error, stdout, stderr) => resolve({ ok: !error, out: String(stdout || stderr || "").trim() })
    )
  })
}

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

/** La regle existe-t-elle deja, active, pour ce programme ? Lecture seule, sans droits particuliers. */
export async function firewallOpen(use: FirewallUse): Promise<boolean> {
  const script =
    `$r = Get-NetFirewallRule -DisplayName ${quote(use.name)} -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' -and $_.Action -eq 'Allow' -and $_.Direction -eq 'Inbound' }; ` +
    `if (-not $r) { 'non'; exit }; ` +
    `$p = $r | Get-NetFirewallApplicationFilter | Where-Object { $_.Program -eq ${quote(process.execPath)} }; ` +
    `if ($p) { 'oui' } else { 'non' }`
  const res = await ps(script, 20_000)
  return /oui/.test(res.out)
}

/**
 * Cree la regle si elle manque. Windows affiche sa demande de confirmation
 * (controle de compte d'utilisateur). Renvoie vrai si l'acces est ouvert.
 */
export async function ensureFirewall(use: FirewallUse): Promise<boolean> {
  if (process.platform !== "win32") return true
  // Pare-feu gere par ailleurs (parc d'entreprise, essais) : JARVIS n'y touche pas.
  if (process.env.JARVIS_NO_FIREWALL === "1") return true
  if (await firewallOpen(use)) return true
  const program = process.execPath
  // Une regle par protocole ; l'ancienne du meme nom (autre emplacement du programme) est remplacee.
  const rules = [
    `Remove-NetFirewallRule -DisplayName ${quote(use.name)} -ErrorAction SilentlyContinue`,
    `New-NetFirewallRule -DisplayName ${quote(use.name)} -Direction Inbound -Action Allow -Profile Any -RemoteAddress LocalSubnet -Program ${quote(program)} -Protocol TCP -LocalPort ${use.tcp.join(",")} | Out-Null`,
    ...(use.udp?.length
      ? [`New-NetFirewallRule -DisplayName ${quote(use.name)} -Direction Inbound -Action Allow -Profile Any -RemoteAddress LocalSubnet -Program ${quote(program)} -Protocol UDP -LocalPort ${use.udp.join(",")} | Out-Null`]
      : []),
    ...(use.tailscale?.length
      ? [
          `New-NetFirewallRule -DisplayName ${quote(use.name)} -Direction Inbound -Action Allow -Profile Any -RemoteAddress 100.64.0.0/10 -Program ${quote(program)} -Protocol TCP -LocalPort ${use.tailscale.join(",")} | Out-Null`
        ]
      : [])
  ].join("; ")
  // La commande elevee est passee encodee, pour ne dependre d'aucun guillemet.
  const encoded = Buffer.from(rules, "utf16le").toString("base64")
  await ps(
    `try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' } catch { }`,
    180_000
  )
  return firewallOpen(use)
}

/** Acces au JARVIS principal par les autres postes de la maison (liaison chiffree, et recherche a l'appairage). */
export const MAIN_ACCESS: FirewallUse = { name: "JARVIS (postes de la maison)", tcp: [8779], udp: [8776], tailscale: [8777] }
/** Acces a l'agent d'un connecteur par le JARVIS principal. */
export const CONNECTOR_ACCESS: FirewallUse = { name: "JARVIS (connecteur)", tcp: [8778], tailscale: [8778] }
