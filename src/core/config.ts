/**
 * Configuration du produit JARVIS.
 *
 * Tout ce qui est propre a une installation (proprietaire, PC distants, Home
 * Assistant, coeur distant, noms des machines) vit ici, dans un seul fichier
 * JSON range avec les donnees de l'utilisateur :
 *
 *   %LOCALAPPDATA%\Jarvis\jarvis.config.json   (Windows)
 *   ~/.jarvis/local/Jarvis/jarvis.config.json  (serveur, via JARVIS_DATA)
 *
 * Par defaut, tout est vide : une installation neuve demarre « vierge », sans
 * aucun PC distant, sans maison connectee, sans coeur. L'assistant de premiere
 * installation ecrit ce fichier. Les secrets (jetons, cles API) ne sont PAS
 * ici : ils restent dans leurs propres fichiers (homeassistant.json, voice.json,
 * agent.json) pour pouvoir exclure ce fichier d'un partage sans perdre de cle.
 *
 * Aucune valeur personnelle n'est codee en dur dans le code : tout defaut
 * personnel passe par ce fichier.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/** Un PC distant pilote par JARVIS (SSH ou WinRM via le reseau prive). */
export type ConfigRemoteHost = {
  /** Nom ou adresse du PC distant (Tailscale, IP, nom reseau). */
  host: string
  /** Nom d'utilisateur sur le PC distant. */
  user: string
  /** Methode preferee. Defaut : ssh. */
  method?: "ssh" | "winrm" | "agent"
  /** Nom affiche dans JARVIS (ex. « FIX »). */
  alias: string
  /** Adresse materielle de la carte reseau, pour le reveil a distance. */
  mac?: string
  /** Webcam du PC distant, nom DirectShow (pour la sentinelle). */
  camera?: string
  /** Certificat du connecteur de ce PC, retenu a l'appairage : sa liaison est chiffree et lui seul est accepte. */
  cert?: string
}

/**
 * Role de ce poste :
 *  - "main" : JARVIS complet (cerveau, voix, ecran). C'est aussi lui le « serveur »
 *    auquel d'autres postes se relient.
 *  - "client" : ecran, micro et voix d'un JARVIS principal installe ailleurs.
 *  - "connector" : aucun ecran ; laisse un JARVIS principal piloter ce PC.
 */
export type JarvisRole = "main" | "client" | "connector"

/** Un poste relie a ce JARVIS par appairage. */
export type PairedDevice = {
  name: string
  role: "client" | "connector"
  address: string
  /** Date de l'appairage (ISO). */
  pairedAt: string
}

export type JarvisConfig = {
  /** Postes relies a ce JARVIS par appairage (pour les lister et les retirer). */
  devices: PairedDevice[]
  /** Role de ce poste. Defaut : "main". */
  role: JarvisRole
  /** Reseau entre les postes. */
  network: {
    /**
     * Ecouter aussi sur le reseau local (et pas seulement sur Tailscale), pour
     * que d'autres postes de la maison se relient. Active au premier appairage.
     */
    lan: boolean
  }
  /** A qui parle JARVIS. Sert a la persona et aux adresses (mail, etc.). */
  owner: {
    /** Prenom ou nom pour s'adresser a l'utilisateur. Vide = generique. */
    name: string
    /** Appellation (« monsieur », « madame », un prenom...). */
    title: string
    /** Adresse e-mail de l'utilisateur (identification uniquement). */
    email: string
  }
  /** PC distants pilotables. Vide par defaut. */
  remoteHosts: ConfigRemoteHost[]
  /** Maison connectee (le jeton reste dans homeassistant.json). */
  homeAssistant: {
    /** URL de Home Assistant (ex. http://192.168.1.50:8123). Vide = non relie. */
    url: string
  }
  /**
   * Coeur JARVIS distant, quand ce poste n'est qu'un client (mode serveur).
   * Vide = ce poste fait tourner JARVIS lui-meme (installation autonome).
   */
  core: {
    /** URL du coeur (ex. http://100.x.y.z:8777). Vide = autonome. */
    url: string
    /** Adresse du coeur sur le reseau local, pour les tests de presence. */
    lan: string
  }
  /** Topologie nommee des machines, telle que l'utilisateur les appelle. */
  machines: {
    /** Nom de CE poste (ex. « Tablette »). Vide = « ce PC ». */
    self: string
    /** Alias -> description, pour que JARVIS sache de quoi on parle. */
    names: Record<string, string>
  }
}

/** Installation vierge : aucun reglage personnel. */
export const BLANK_CONFIG: JarvisConfig = {
  devices: [],
  role: "main",
  network: { lan: false },
  owner: { name: "", title: "monsieur", email: "" },
  remoteHosts: [],
  homeAssistant: { url: "" },
  core: { url: "", lan: "" },
  machines: { self: "", names: {} }
}

/** Chemin du fichier de configuration dans le dossier de donnees. */
export function configPath(): string {
  const base = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
  return join(base, "Jarvis", "jarvis.config.json")
}

/** Fusion peu profonde, cle par cle, des reglages lus par-dessus les defauts. */
function merge(base: JarvisConfig, over: Partial<JarvisConfig>): JarvisConfig {
  return {
    devices: Array.isArray(over.devices) ? over.devices : base.devices,
    role: over.role === "client" || over.role === "connector" || over.role === "main" ? over.role : base.role,
    network: { ...base.network, ...(over.network ?? {}) },
    owner: { ...base.owner, ...(over.owner ?? {}) },
    remoteHosts: Array.isArray(over.remoteHosts) ? over.remoteHosts : base.remoteHosts,
    homeAssistant: { ...base.homeAssistant, ...(over.homeAssistant ?? {}) },
    core: { ...base.core, ...(over.core ?? {}) },
    machines: {
      self: over.machines?.self ?? base.machines.self,
      names: { ...base.machines.names, ...(over.machines?.names ?? {}) }
    }
  }
}

let cached: JarvisConfig | null = null

/** Configuration courante (lue une fois, puis gardee en memoire). */
export function cfg(): JarvisConfig {
  if (cached) return cached
  try {
    const raw = readFileSync(configPath(), "utf8").replace(/^﻿/, "")
    const parsed = JSON.parse(raw) as Partial<JarvisConfig>
    cached = merge(BLANK_CONFIG, parsed)
  } catch {
    // Pas de fichier, ou illisible : installation vierge.
    cached = merge(BLANK_CONFIG, {})
  }
  return cached
}

/** Force une relecture au prochain acces (apres ecriture par l'assistant). */
export function reloadConfig(): void {
  cached = null
}

/** Rien de configure du tout : premiere installation. */
export function isBlank(): boolean {
  const c = cfg()
  return (
    !c.owner.name &&
    c.remoteHosts.length === 0 &&
    !c.homeAssistant.url &&
    !c.core.url
  )
}

/** Le fichier de configuration existe-t-il deja sur disque ? */
export function configExists(): boolean {
  try {
    return existsSync(configPath())
  } catch {
    return false
  }
}

/** Ecrit la configuration complete sur disque et rafraichit le cache. */
export function saveConfig(next: JarvisConfig): void {
  const p = configPath()
  mkdirSync(join(p, ".."), { recursive: true })
  writeFileSync(p, JSON.stringify(next, null, 2), "utf8")
  cached = next
}

/** Fusionne des reglages dans la config courante et l'enregistre. */
export function patchConfig(partial: Partial<JarvisConfig>): JarvisConfig {
  const next = merge(cfg(), partial)
  saveConfig(next)
  return next
}
