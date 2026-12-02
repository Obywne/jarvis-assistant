import type { PanelData } from "./panel"

export type JarvisStatus = "boot" | "idle" | "listening" | "thinking" | "speaking" | "error"

export type JarvisApp =
  | "notepad"
  | "explorer"
  | "calculator"
  | "terminal"
  | "monitor"
  | "skills"
  | "mirror"
  | "panel"
  | "player"
  | "dashboard"
  | "globe"
  | "fixscreen"

/** Lieu affiche sur le globe holographique. */
/**
 * Hologramme projete autour du coeur : une scene (voiture, maison, pc, globe,
 * controle) et jusqu'a quatre valeurs reelles affichees dans les modules.
 */
export type HoloScene = {
  scene: "voiture" | "maison" | "pc" | "globe" | "controle" | "aucun"
  title?: string
  fields?: { k: string; v: string; sub?: string; tone?: "ok" | "warn" | "bad" }[]
  /** Parties du modele a mettre en evidence (coffre, portes, charge, salon, gpu...). */
  active?: string[]
  /** Niveau de 0 a 100 (batterie de la voiture, charge du PC...). */
  level?: number
  lat?: number
  lon?: number
}

export type GlobePlace = {
  name: string
  country?: string
  region?: string
  lat: number
  lon: number
  timezone?: string
  temp?: number
  condition?: string
}

/** Fenêtre Windows capturable, telle que proposée par Electron. */
export type CapturableWindow = {
  id: string
  name: string
  thumbnail: string | null
  icon: string | null
}

export type DirEntry = {
  name: string
  path: string
  dir: boolean
  size: number
  mtime: number
}

/** Moteur de synthèse effectivement utilisé par JARVIS. */
export type VoiceEngine = "edge" | "fish" | "eleven"

/** Réglage de voix proposé dans le panneau de calibrage. */
export type VoicePresetInfo = {
  id: string
  label: string
  blurb: string
  voice: string
}

/** État public de la voix (aucune clé API n'est exposée au renderer). */
export type VoiceState = {
  preset: string
  presetLabel: string
  presets: VoicePresetInfo[]
  rate: number
  pitch: number
  depth: number
  engine: VoiceEngine
  enginePref: "auto" | VoiceEngine
  hasFish: boolean
  hasEleven: boolean
  fishModel: string
  fishVoices: Array<{ id: string; label: string; blurb: string }>
  elevenVoice: string
}

export type VoicePatch = {
  preset?: string
  rate?: number
  pitch?: number
  depth?: number
  engine?: "auto" | VoiceEngine
  fishKey?: string
  fishModel?: string
  elevenKey?: string
  elevenVoice?: string
}

export type JarvisEvent =
  | { type: "state"; status: JarvisStatus }
  /** `from` : « phone » quand la demande vient de l'appli du telephone (c'est alors lui qui dit la reponse). */
  | { type: "user"; id: string; text: string; from?: "phone" }
  | { type: "history"; items: { role: "user" | "assistant"; text: string; at: number }[] }
  | { type: "assistant_start"; id: string }
  | { type: "assistant_delta"; id: string; delta: string }
  | { type: "assistant_end"; id: string; text: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_call"; id: string; input: unknown }
  | { type: "tool_end"; id: string; status: "ok" | "error"; output?: string; error?: string }
  | { type: "permission"; id: string; action: string; resources: string[] }
  | { type: "model"; name: string; agent?: string }
  | { type: "heard"; text: string; confidence: number; accepted: boolean }
  | { type: "voice"; state: "ready" | "off" | "error"; detail?: string }
  | { type: "halt" }
  | { type: "wake"; active: boolean; timeoutMs?: number }
  | { type: "metrics"; cpu: number; mem: number }
  | { type: "notice"; level: "info" | "error"; message: string }
  | { type: "app_open"; app: JarvisApp }
  | { type: "app_close"; app: JarvisApp }
  | { type: "notepad_set"; text: string; append?: boolean }
  | { type: "explorer_open"; path?: string }
  | { type: "calc_eval"; expression: string }
  | { type: "terminal_run"; command: string }
  | { type: "mirror_open"; match?: string }
  | { type: "player_open"; folder?: string }
  | { type: "dashboard_open" }
  | { type: "globe_focus"; place: GlobePlace }
  /** Surveillance webcam de ce PC (mode sentinelle). */
  | { type: "sentinel"; active: boolean }
  /** Enregistrer le visage de monsieur via la webcam. */
  | { type: "face_enroll" }
  | { type: "panel_show"; panel: PanelData }
  /** Commande système exécutée par l'agent, projetée dans le terminal. */
  | { type: "shell_trace"; id: string; command?: string; output?: string; status?: "running" | "ok" | "error" }
  /** Acquittement immédiat, prononcé sans attendre le modèle. */
  | { type: "ack"; text: string }
  /** Alarme échue : alerte plein écran + fanfare, jusqu'à acquittement. */
  | { type: "alarm_alert"; id: string; label: string; at: number }
  /** Ouvre le panneau de calibrage vocal. */
  | { type: "voice_panel" }
  /** Atelier : generation d'image ou de video sur le PC fixe (etat en direct). */
  | { type: "forge"; job: ForgeJob }
  | { type: "holo"; holo: HoloScene }

/** visage = photo transformee en gardant le visage ; retouche = photo reinterpretee. */
export type ForgeMode = "image" | "visage" | "retouche" | "video"

export type ForgeJob = {
  id: string
  mode: ForgeMode
  /** Consigne de monsieur, en francais. */
  label: string
  status: "queued" | "running" | "done" | "error"
  /** Progression globale, de 0 a 1. */
  progress: number
  /** Etape en cours, en majuscules (« SYNTHESE », « RENDU »...). */
  stage: string
  /** Travaux devant celui-ci dans la file de ComfyUI. */
  ahead: number
  hasSource: boolean
  result?: { kind: "image" | "video"; ext: string; width?: number; height?: number }
  error?: string
  startedAt: number
  endedAt?: number
}

export type JarvisApi = {
  send: (text: string) => Promise<void>
  interrupt: () => Promise<void>
  hide: () => Promise<void>
  tts: (text: string) => Promise<string | null>
  ptt: (down: boolean) => Promise<void>
  voice: (enabled: boolean) => Promise<void>
  speaking: (value: boolean) => Promise<void>
  command: (wav: ArrayBuffer | null) => Promise<string>
  windows: () => Promise<CapturableWindow[]>
  battery: (level: number, charging: boolean) => Promise<void>
  alarmSound: () => Promise<string | null>
  snapshot: () => Promise<{
    model: string
    voice: "ready" | "off" | "error"
    status: JarvisStatus
  }>
  saveText: (name: string, content: string) => Promise<string | null>
  openText: () => Promise<{ path: string; content: string } | null>
  readText: (path: string) => Promise<{ path: string; content: string } | null>
  listDir: (path?: string) => Promise<{ path: string; entries: DirEntry[] }>
  run: (command: string) => Promise<{ output: string; code: number }>
  openPath: (path: string) => Promise<void>
  /** Ouvre une adresse http(s) dans le navigateur par défaut. */
  openExternal: (url: string) => Promise<void>
  /** Réglages de voix et disponibilité des moteurs premium. */
  voiceGet: () => Promise<VoiceState>
  voiceSet: (patch: VoicePatch) => Promise<VoiceState>
  /** Capture de l'ecran du PC fixe (JPEG en base64), ou null. */
  fixShot: () => Promise<string | null>
  /** Photo webcam prise par la sentinelle de ce PC. */
  sentinelShot: (jpeg: ArrayBuffer, note?: string) => Promise<void>
  /** Modele d'analyse de visage (manifeste + poids). */
  faceModel: (name: string) => Promise<{ manifest: unknown; bin: ArrayBuffer } | null>
  /** Empreintes faciales de monsieur, si enregistrees. */
  faceLoad: () => Promise<number[][] | null>
  faceSave: (descriptors: number[][]) => Promise<string>
  /** Monsieur reconnu devant la sentinelle : elle se desactive. */
  faceWelcome: () => Promise<void>
  /** Atelier : photo deposee + consigne de monsieur. */
  forgeCreate: (image: ArrayBuffer | null, text: string) => Promise<string>
  /** Fichier d'une creation (resultat ou photo source). */
  forgeFile: (id: string, source?: boolean) => Promise<{ mime: string; data: ArrayBuffer } | null>
  /** Enregistrer sous... / afficher dans l'explorateur. */
  forgeSave: (id: string) => Promise<string | null>
  forgeReveal: (id: string) => Promise<void>
  onEvent: (cb: (event: JarvisEvent) => void) => () => void
}
