import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir, networkInterfaces } from "node:os"
import { join } from "node:path"

/**
 * Ligne de commande du telephone (le shell d'Android, joint par ADB a travers
 * Tailscale). C'est le chemin le plus court pour agir sur le telephone : un
 * reglage change en une commande (un tiers de seconde), la ou le pilotage par
 * l'ecran demande d'ouvrir les reglages et de toucher dix fois.
 *
 * Android tient cette ligne de commande fermee. Elle s'ouvre une fois, par
 * monsieur : options de developpement, debogage sans fil, association avec ce
 * PC (`telephone shell associer`), puis `telephone shell armer` la fixe sur le
 * port 5555 jusqu'au prochain redemarrage du telephone. Seule la cle de ce PC
 * (%USERPROFILE%\.android\adbkey, jamais dans le depot) y est acceptee.
 *
 * Fermee ou absente, rien ne casse : chaque appel repond pourquoi, et JARVIS
 * retombe sur le pilotage par l'ecran.
 */
const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const ADB = join(DIR, "adb", "platform-tools", process.platform === "win32" ? "adb.exe" : "adb")
const STATE = join(DIR, "phone-shell.json")
const LOG = join(DIR, "android", "app.log")
const PORT = 5555
const PACKAGE = "fr.jarvis.mobile"

type Link = "pret" | "ferme" | "refuse" | "absent" | "inconnu"

const WHY: Record<Exclude<Link, "pret">, string> = {
  absent: "ligne de commande indisponible : l'outil adb n'est pas installe sur ce PC",
  inconnu: "adresse du telephone inconnue : l'appli JARVIS doit s'etre reliee au moins une fois",
  ferme:
    "ligne de commande du telephone fermee (jamais ouverte, ou telephone redemarre depuis) : utilise le pilotage par l'ecran, et dis a monsieur qu'elle se rouvre avec le debogage sans fil (telephone shell armer)",
  refuse: "le telephone n'a pas autorise ce PC : monsieur doit accepter la demande de debogage affichee sur le telephone, en cochant « Toujours autoriser »"
}

let host = ""
let loading: Promise<void> | null = null
/** Deja ouverte une fois par monsieur : tant que ce n'est pas le cas, rien n'est tente (ni outil lance, ni attente). */
let armedOnce = false
let lastRearm = 0

type PhoneCall = (action: string, args: string[], timeoutMs: number) => Promise<{ ok: boolean; text: string }>
let phone: PhoneCall | null = null

/** Le serveur mobile, vu d'ici : de quoi demander a l'appli de rallumer le debogage sans fil. */
export function setShellPhone(call: PhoneCall | null) {
  phone = call
}
/** La liaison a ete verifiee et reste tenue pour bonne jusqu'a cet instant. */
let readyUntil = 0
/** Trouvee fermee : inutile de la reessayer a chaque demande pendant la minute qui suit. */
let closedUntil = 0
let idle: ReturnType<typeof setTimeout> | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const serial = () => `${host}:${PORT}`

function adb(args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // ADB_MDNS=0 : pas de recherche sur le reseau local (elle ferait apparaitre une demande du pare-feu de Windows).
    execFile(ADB, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ADB_MDNS: "0" } }, (error, stdout, stderr) => {
      const out = [String(stdout ?? "").trim(), String(stderr ?? "").trim()].filter(Boolean).join("\n")
      const raw = error ? (error as { code?: unknown }).code : 0
      resolve({ code: typeof raw === "number" ? raw : error ? 1 : 0, out })
    })
  })
}

/** Lit l'etat garde, une seule fois ; tous ceux qui en ont besoin attendent la meme lecture. */
function load(): Promise<void> {
  loading ??= (async () => {
    try {
      const parsed = JSON.parse(await readFile(STATE, "utf8"))
      if (typeof parsed?.host === "string" && !host) host = parsed.host
      armedOnce = parsed?.armed === true
    } catch {
      /* jamais arme */
    }
  })()
  return loading
}

async function save() {
  await mkdir(DIR, { recursive: true })
  await writeFile(STATE, JSON.stringify({ host, armed: armedOnce }, null, 2), "utf8").catch(() => {})
}

async function log(line: string) {
  await appendFile(LOG, `${new Date().toLocaleTimeString("fr-FR")} ${line}\n`).catch(() => {})
}

/** Adresses deja ecartees (une ligne au journal par adresse suffit). */
const ignored = new Set<string>()

/**
 * L'appli du telephone vient de se relier : son adresse Tailscale est celle ou
 * joindre sa ligne de commande. Seule la vraie appli Android compte (elle se
 * presente comme telle) : un essai lance depuis ce PC ou un autre appareil
 * ouvre la meme liaison, et son adresse remplacait celle du telephone
 * (constate le 18/11/2026).
 */
export function notePhoneAddress(address: string | undefined, client: string | undefined) {
  const ip = String(address ?? "").replace(/^::ffff:/, "")
  const [a, b] = ip.split(".").map(Number)
  if (!(a === 100 && b >= 64 && b <= 127)) return
  const own = Object.values(networkInterfaces()).some((list) => list?.some((i) => i.address === ip))
  if (own || !/android/i.test(String(client ?? ""))) {
    if (!ignored.has(ip)) {
      ignored.add(ip)
      void log(`[shell] adresse ${ip} non retenue pour la ligne de commande (client « ${String(client ?? "").slice(0, 60)} »)`)
    }
    return
  }
  // L'etat garde est lu d'abord : sinon cette ecriture effacerait « deja ouverte une fois » a chaque demarrage de JARVIS.
  void load().then(() => {
    if (ip === host) return
    host = ip
    readyUntil = 0
    return save()
  })
}

function lineOf(devices: string, id: string): string {
  return devices.split(/\r?\n/).find((l) => l.startsWith(id + "\t")) ?? ""
}

/** S'assure que la ligne de commande repond. Un essai prend moins d'une seconde quand elle est ouverte. */
async function connect(): Promise<Link> {
  if (!existsSync(ADB)) return "absent"
  await load()
  if (!host) return "inconnu"
  if (!armedOnce) return "ferme"
  if (Date.now() < readyUntil) return "pret"
  if (Date.now() < closedUntil) return "ferme"
  const closed = (): Link => {
    closedUntil = Date.now() + 60_000
    return "ferme"
  }
  let line = lineOf((await adb(["devices"], 10_000)).out, serial())
  if (!/\tdevice$/.test(line)) {
    const tried = await adb(["connect", serial()], 10_000)
    if (/unauthorized|failed to authenticate/i.test(tried.out)) return "refuse"
    if (!/connected to/i.test(tried.out)) return closed()
    line = lineOf((await adb(["devices"], 10_000)).out, serial())
    if (/\tunauthorized$/.test(line)) return "refuse"
    if (!/\tdevice$/.test(line)) return closed()
  }
  closedUntil = 0
  readyUntil = Date.now() + 45_000
  return "pret"
}

/** La liaison ne reste pas ouverte sans raison : elle est rendue apres trois minutes sans commande. */
function release() {
  if (idle) clearTimeout(idle)
  idle = setTimeout(() => {
    idle = null
    readyUntil = 0
    if (host) void adb(["disconnect", serial()], 5_000)
  }, 3 * 60_000)
}

/**
 * Commandes que JARVIS ne lance jamais de lui-meme : elles effacent, desinstallent,
 * redemarrent, ou ferment la ligne de commande et le pilotage. Monsieur les fait a la main.
 */
const FORBIDDEN: [RegExp, string][] = [
  [/\brm\s+(-\w*\s+)*-\w*[rR]/, "suppression de dossiers"],
  [/\bpm\s+(uninstall|clear|disable|disable-user|hide|suspend)\b/, "desinstallation, effacement ou blocage d'une appli"],
  [/\b(reboot|svc\s+power\s+(reboot|shutdown))\b/, "redemarrage ou extinction"],
  [/MASTER_CLEAR|FACTORY_RESET|\bwipe\b|\brecovery\b/i, "reinitialisation"],
  [/\b(dd|mkfs\w*|mke2fs|format)\b\s/, "ecriture brute sur le stockage"],
  [/\b(locksettings|lock_settings)\b/, "modification du verrouillage"],
  [/settings\s+put\s+global\s+(adb_|development_settings_enabled)/, "fermeture du debogage"],
  [/\bsetprop\b.*\badb\b|\bsvc\s+usb\b/, "fermeture du debogage"],
  [/\bcontent\s+(delete|update|insert)\b/, "modification des donnees des applis"],
  [/\bam\s+(kill-all|clear-debug-app)\b|\bcmd\s+package\s+(uninstall|clear)\b/, "arret ou effacement d'applis"]
]

export function forbidden(command: string): string | null {
  for (const [pattern, why] of FORBIDDEN) if (pattern.test(command)) return `commande refusee (${why}) : monsieur peut la faire lui-meme`
  // La liste des services d'accessibilite ne s'ecrit que par « telephone service » : une erreur y couperait le pilotage de JARVIS.
  if (/settings\s+(put|delete)\s+secure\s+(enabled_accessibility_services|accessibility_enabled)/.test(command)) {
    return 'commande refusee : pour activer ou couper un service d\'accessibilite, utilise telephone service "<nom>" on|off'
  }
  return null
}

export type ShellResult = { ok: boolean; out: string; ms: number }

/** Lance une commande dans le shell du telephone. `ok` est faux si elle echoue ou si la ligne de commande est fermee (`out` dit pourquoi). */
export async function shellRun(command: string, timeoutMs = 15_000, guard = true): Promise<ShellResult> {
  const started = Date.now()
  const refused = guard ? forbidden(command) : null
  if (refused) return { ok: false, out: refused, ms: 0 }
  let link = await connect()
  // Fermee par un redemarrage du telephone : elle se rouvre seule si c'est possible.
  if (link === "ferme" && (await shellRearm())) link = await connect()
  if (link !== "pret") return { ok: false, out: WHY[link], ms: Date.now() - started }
  let r = await adb(["-s", serial(), "shell", command], timeoutMs)
  if (r.code !== 0 && /device offline|device '.*' not found|no devices|closed|unauthorized/i.test(r.out)) {
    readyUntil = 0
    let again = await connect()
    if (again === "ferme" && (await shellRearm())) again = await connect()
    if (again !== "pret") return { ok: false, out: WHY[again], ms: Date.now() - started }
    r = await adb(["-s", serial(), "shell", command], timeoutMs)
  }
  release()
  const ms = Date.now() - started
  void log(`[shell ${ms} ms] ${command.slice(0, 140)} -> ${r.code === 0 ? "ok" : "code " + r.code}`)
  return { ok: r.code === 0, out: r.out.slice(0, 6000), ms }
}

/** Vrai si la ligne de commande repond en ce moment. */
export async function shellReady(): Promise<boolean> {
  return (await connect()) === "pret"
}

/** Etat en une phrase, pour monsieur ou pour le cerveau. */
export async function shellStatus(): Promise<string> {
  const link = await connect()
  if (link !== "pret") return WHY[link]
  const r = await shellRun("getprop ro.build.version.release; getprop ro.product.model", 8_000)
  release()
  return r.ok ? `ligne de commande du telephone ouverte (${r.out.split(/\r?\n/).reverse().join(", Android ")}), ${r.ms} ms par commande` : `ligne de commande ouverte mais muette : ${r.out}`
}

/** Association de ce PC avec le telephone : adresse et port de la fenetre « Associer l'appareil avec un code », puis le code. */
export async function shellPair(hostPort: string, code: string): Promise<{ ok: boolean; text: string }> {
  if (!existsSync(ADB)) return { ok: false, text: WHY.absent }
  if (!/^[\w.:-]+:\d{2,5}$/.test(hostPort) || !/^\d{6}$/.test(code)) return { ok: false, text: "usage : telephone shell associer <adresse:port> <code a six chiffres>" }
  await load()
  let r = await adb(["pair", hostPort, code], 25_000)
  // Le PC n'est pas sur le meme Wi-Fi que le telephone : meme port, par son adresse Tailscale.
  const port = hostPort.replace(/^.*:/, "")
  if (!/successfully paired/i.test(r.out) && host && !hostPort.startsWith(host + ":")) r = await adb(["pair", `${host}:${port}`, code], 25_000)
  const ok = /successfully paired/i.test(r.out)
  void log(`[shell] association avec ${hostPort} : ${ok ? "reussie" : r.out.slice(0, 120)}`)
  return { ok, text: ok ? "telephone associe a ce PC" : `association refusee : ${r.out.slice(0, 200) || "pas de reponse"} (le code change a chaque ouverture de la fenetre)` }
}

/**
 * Fixe la ligne de commande sur le port 5555 a partir du debogage sans fil
 * (`wireless` : adresse et port affiches sur l'ecran « Debogage sans fil »).
 * Elle reste alors ouverte, sur n'importe quel reseau, jusqu'au prochain
 * redemarrage du telephone.
 */
export async function shellArm(wireless: string): Promise<{ ok: boolean; text: string }> {
  if (!existsSync(ADB)) return { ok: false, text: WHY.absent }
  await load()
  if (wireless === "usb") return armByCable()
  if (!/^[\w.:-]+:\d{2,5}$/.test(wireless)) return { ok: false, text: "usage : telephone shell armer usb (telephone branche sur ce PC), ou armer <adresse:port du debogage sans fil>" }
  let linked = await adb(["connect", wireless], 15_000)
  // Le PC n'est pas sur le meme Wi-Fi que le telephone : meme port, par son adresse Tailscale.
  if (!/connected to/i.test(linked.out) && host && !wireless.startsWith(host + ":")) {
    const other = `${host}:${wireless.replace(/^.*:/, "")}`
    const second = await adb(["connect", other], 15_000)
    if (/connected to/i.test(second.out)) {
      linked = second
      wireless = other
    }
  }
  if (!/connected to/i.test(linked.out)) return { ok: false, text: `debogage sans fil injoignable a ${wireless} : ${linked.out.slice(0, 160) || "pas de reponse"} (telephone sur le Wi-Fi, appareil associe ?)` }
  const fixed = await adb(["-s", wireless, "tcpip", String(PORT)], 15_000)
  void log(`[shell] passage sur le port ${PORT} : ${fixed.out.slice(0, 120)}`)
  await sleep(3000)
  await adb(["disconnect", wireless], 5_000)
  // Sans adresse Tailscale connue, on garde celle du reseau local.
  if (!host) host = wireless.replace(/:\d+$/, "")
  return finishArm()
}

/**
 * Ouverture par le cable : telephone branche sur ce PC, « Debogage USB » actif et ce PC autorise sur
 * l'ecran du telephone. Ni Wi-Fi ni code a saisir. Le cable peut etre retire ensuite.
 */
async function armByCable(): Promise<{ ok: boolean; text: string }> {
  if (!host) return { ok: false, text: WHY.inconnu }
  const lines = (await adb(["devices"], 15_000)).out.split(/\r?\n/).filter((l) => l.includes("\t") && !/^[\w.-]+:\d+\t/.test(l))
  const ready = lines.find((l) => /\tdevice$/.test(l))
  if (!ready) {
    return {
      ok: false,
      text: lines.some((l) => /\tunauthorized$/.test(l))
        ? "telephone vu sur le cable, mais il n'a pas autorise ce PC : accepter « Autoriser le debogage USB » sur son ecran, en cochant « Toujours autoriser »"
        : "aucun telephone vu sur le cable : « Debogage USB » actif dans les options de developpement ? cable qui transporte les donnees ? (il manque peut-etre le pilote USB du telephone sur ce PC)"
    }
  }
  const cable = ready.split("\t")[0]
  const fixed = await adb(["-s", cable, "tcpip", String(PORT)], 15_000)
  void log(`[shell] par le cable, passage sur le port ${PORT} : ${fixed.out.slice(0, 120)}`)
  await sleep(3000)
  return finishArm()
}

/** Le port est demande : on verifie que la ligne de commande repond par le reseau, et on le retient. */
async function finishArm(): Promise<{ ok: boolean; text: string }> {
  readyUntil = 0
  closedUntil = 0
  const before = armedOnce
  armedOnce = true
  let link = await connect()
  if (link !== "pret") {
    await sleep(2500)
    link = await connect()
  }
  if (link !== "pret") {
    armedOnce = before
    return { ok: false, text: `port ${PORT} demande, mais le telephone ne repond pas a ${serial()} : ${WHY[link]}` }
  }
  await save()
  // L'appli pourra rouvrir elle-meme le debogage sans fil apres un redemarrage (sans effet si elle ne le demande pas encore).
  await adb(["-s", serial(), "shell", `pm grant ${PACKAGE} android.permission.WRITE_SECURE_SETTINGS`], 10_000)
  // Le debogage sans fil s'eteint seul des que le telephone quitte son Wi-Fi ; si le debogage USB est coupe lui
  // aussi, Android arrete alors tout le debogage et la ligne de commande avec (constate le 18/11/2026). On le
  // laisse donc actif : c'est lui qui la garde ouverte en 4G, jusqu'au redemarrage.
  await adb(["-s", serial(), "shell", "settings put global adb_enabled 1"], 10_000)
  release()
  return { ok: true, text: `ligne de commande ouverte sur ${serial()}, jusqu'au prochain redemarrage du telephone` }
}

/**
 * Le telephone a redemarre : la ligne de commande s'est refermee. Si monsieur
 * l'a deja ouverte une fois, l'appli rallume elle-meme le debogage sans fil
 * (elle en a recu le droit), dit sur quel port il ecoute, et le PC rouvre la
 * ligne de commande. Rien a faire pour monsieur, pourvu que le telephone soit
 * sur un Wi-Fi deja autorise. Un essai toutes les cinq minutes au plus.
 */
export async function shellRearm(): Promise<boolean> {
  await load()
  if (!phone || !armedOnce || !existsSync(ADB) || Date.now() - lastRearm < 5 * 60_000) return false
  lastRearm = Date.now()
  const lit = await phone("debogage-sans-fil", ["on"], 20_000).catch(() => ({ ok: false, text: "" }))
  const where = /(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})/.exec(lit.text)
  void log(`[shell] reouverture apres redemarrage : ${lit.ok && where ? where[0] : lit.text.slice(0, 160) || "pas de reponse de l'appli"}`)
  if (!lit.ok || !where) return false
  // (Par le reseau local d'abord, sinon par Tailscale : shellArm essaie les deux.)
  const armed = await shellArm(where[0])
  void phone("debogage-sans-fil", ["off"], 10_000).catch(() => null)
  void log(`[shell] ${armed.text}`)
  return armed.ok
}

/** L'appli vient de se relier : si la ligne de commande s'est refermee entre-temps, on la rouvre sans attendre qu'elle serve. */
export async function shellWake() {
  await load()
  if (!armedOnce || !existsSync(ADB)) return
  if ((await connect()) === "ferme") await shellRearm()
}

// ---------------------------------------------------------------- reglages en une commande

type Toggle = { on: string; off: string; get?: string; yes: string; no: string; cuts?: "on" | "off" }

/**
 * Reglages qui se basculent en une commande. `cuts` : ce sens-la peut couper la
 * liaison avec le telephone (mode avion, donnees) ; la confirmation ne revient alors pas toujours.
 */
const TOGGLES: Record<string, Toggle> = {
  wifi: { on: "svc wifi enable", off: "svc wifi disable", get: "settings get global wifi_on", yes: "Wi-Fi activé.", no: "Wi-Fi coupé.", cuts: "off" },
  bluetooth: { on: "svc bluetooth enable", off: "svc bluetooth disable", get: "settings get global bluetooth_on", yes: "Bluetooth activé.", no: "Bluetooth coupé." },
  donnees: { on: "svc data enable", off: "svc data disable", get: "settings get global mobile_data", yes: "Données mobiles activées.", no: "Données mobiles coupées.", cuts: "off" },
  avion: { on: "cmd connectivity airplane-mode enable", off: "cmd connectivity airplane-mode disable", get: "settings get global airplane_mode_on", yes: "Mode avion activé.", no: "Mode avion désactivé.", cuts: "on" },
  sombre: { on: "cmd uimode night yes", off: "cmd uimode night no", get: "cmd uimode night", yes: "Mode sombre activé.", no: "Mode clair activé." },
  economie: { on: "settings put global low_power 1", off: "settings put global low_power 0", get: "settings get global low_power", yes: "Économie d'énergie activée.", no: "Économie d'énergie désactivée." },
  localisation: { on: "cmd location set-location-enabled true", off: "cmd location set-location-enabled false", get: "cmd location is-location-enabled", yes: "Localisation activée.", no: "Localisation coupée." },
  nfc: { on: "svc nfc enable", off: "svc nfc disable", get: "dumpsys nfc | grep -m1 mState=", yes: "NFC activé.", no: "NFC coupé." },
  rotation: { on: "settings put system accelerometer_rotation 1", off: "settings put system accelerometer_rotation 0", get: "settings get system accelerometer_rotation", yes: "Rotation automatique activée.", no: "Rotation automatique coupée." },
  "ne-pas-deranger": { on: "cmd notification set_dnd priority", off: "cmd notification set_dnd off", get: "settings get global zen_mode", yes: "Mode ne pas déranger activé.", no: "Mode ne pas déranger désactivé." }
}

export const TOGGLE_NAMES = Object.keys(TOGGLES)

/** Ce que le telephone repond quand on relit un reglage : « 1 », « true », « Night mode: yes »... */
export function readsOn(out: string): boolean | null {
  const last = out.trim().split(/\r?\n/).pop()?.trim().toLowerCase() ?? ""
  if (/^(1|2|3|true|on|yes)$/.test(last) || /[:=]\s*(yes|on|true)$/.test(last)) return true
  if (/^(0|false|off|no)$/.test(last) || /[:=]\s*(no|off|false|auto)$/.test(last)) return false
  return null
}

/** Bascule un reglage et verifie qu'il a pris. `text` est la phrase a dire a monsieur. */
export async function phoneToggle(name: string, on: boolean): Promise<{ ok: boolean; text: string }> {
  const t = TOGGLES[name]
  if (!t) return { ok: false, text: `reglage inconnu : ${name} (${TOGGLE_NAMES.join(", ")})` }
  const set = on ? t.on : t.off
  const cutting = t.cuts === (on ? "on" : "off")
  // Tout part en une seule commande : le reglage, une courte pause, puis sa relecture.
  const r = await shellRun(t.get ? `${set}; sleep 0.5; ${t.get}` : set, cutting ? 6_000 : 12_000, false)
  const said = on ? t.yes : t.no
  if (!r.ok) {
    // Couper le reseau du telephone coupe aussi la reponse : l'ordre est parti, c'est le resultat attendu.
    if (cutting && r.ms >= 4_000) return { ok: true, text: said }
    return { ok: false, text: r.out }
  }
  const state = t.get ? readsOn(r.out) : on
  if (state === null || state === on) return { ok: true, text: said }
  return { ok: false, text: `le telephone a garde l'ancien reglage (${name} : ${r.out.split(/\r?\n/).pop()})` }
}

/** Luminosite de l'ecran, en pour cent (le reglage automatique est coupe, sinon il reprendrait la main). */
export async function phoneBrightness(percent: number): Promise<{ ok: boolean; text: string }> {
  const p = Math.min(100, Math.max(1, Math.round(percent)))
  const r = await shellRun(`settings put system screen_brightness_mode 0; settings put system screen_brightness ${Math.round((p * 255) / 100)}`, 10_000, false)
  return r.ok ? { ok: true, text: `Luminosité à ${p} pour cent.` } : { ok: false, text: r.out }
}

const squash = (s: string) => s.normalize("NFD").replace(/[^a-zA-Z0-9]+/g, "").toLowerCase()
/** « pkg/.Classe » et « pkg/pkg.Classe » designent le meme service. */
const full = (id: string) => id.replace(/^([^/]+)\/\./, "$1/$1.")

/** Dans la liste des services installes, celui que designe le nom dit par monsieur (« Voice Access », « TalkBack »). */
export function matchService(label: string, components: string[]): string | null {
  const want = squash(label).replace(/^(le|la|l)(?=service)/, "").replace(/^service/, "")
  const alias: Record<string, string> = { accesvocal: "voiceaccess", accesvoix: "voiceaccess", talkback: "talkback", lecteurdecran: "talkback" }
  const key = alias[want] ?? want
  if (key.length < 4) return null
  const hits = components.filter((c) => squash(c).includes(key))
  return hits.length === 1 ? hits[0] : null
}

/** Nouvelle liste des services actifs apres l'ajout ou le retrait de `id`. Les services de JARVIS n'en sortent jamais. */
export function editServices(current: string, id: string, on: boolean): string {
  const list = current.trim() === "null" ? [] : current.trim().split(":").map((s) => s.trim()).filter(Boolean)
  const target = full(id)
  const kept = list.filter((s) => full(s) !== target || s.startsWith(PACKAGE + "/"))
  if (on && !kept.some((s) => full(s) === target)) kept.push(target)
  return kept.join(":")
}

/** Active ou coupe un service d'accessibilite (Voice Access, TalkBack...) sans passer par les reglages. */
export async function phoneService(label: string, on: boolean): Promise<{ ok: boolean; text: string }> {
  const listed = await shellRun("cmd package query-services --components -a android.accessibilityservice.AccessibilityService; echo ---; settings get secure enabled_accessibility_services", 12_000, false)
  if (!listed.ok) return { ok: false, text: listed.out }
  const [installed, enabled = ""] = listed.out.split(/^---$/m)
  const components = installed.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.]+\/[\w.$]+$/.test(l))
  const id = matchService(label, components)
  if (!id) return { ok: false, text: `service « ${label} » introuvable ou ambigu parmi : ${components.map((c) => c.split("/")[0].split(".").pop()).join(", ")}` }
  if (id.startsWith(PACKAGE + "/")) return { ok: false, text: "ce service est celui de JARVIS : il reste actif" }
  const before = enabled.trim()
  const after = editServices(before, id, on)
  if (after === (before === "null" ? "" : before)) return { ok: true, text: `${label} était déjà ${on ? "actif" : "coupé"}.` }
  // Garde-fou : les services de JARVIS presents avant doivent l'etre apres.
  const ours = before.split(":").filter((s) => s.startsWith(PACKAGE + "/"))
  if (ours.some((s) => !after.split(":").includes(s))) return { ok: false, text: "modification annulee : elle aurait coupe le pilotage de JARVIS" }
  const r = await shellRun(`settings put secure enabled_accessibility_services '${after}'; settings put secure accessibility_enabled 1; settings get secure enabled_accessibility_services`, 12_000, false)
  if (!r.ok) return { ok: false, text: r.out }
  const now = (r.out.trim().split(/\r?\n/).pop() ?? "").split(":").map(full)
  const active = now.includes(full(id))
  return active === on ? { ok: true, text: `${label} ${on ? "activé" : "désactivé"}.` } : { ok: false, text: `le telephone a garde l'ancien etat pour ${label}` }
}
