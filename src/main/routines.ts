import { readFileSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

/**
 * Scenarios et routines : une phrase, plusieurs actions. Monsieur les cree a
 * la voix ; l'agent les enregistre avec `jarvis-ui scenario creer ...`.
 *
 * Deux sortes d'etapes :
 * - gestes directs, marques d'un « @ » (« @tel ouvrir Tesla », « @pc fix
 *   launch steam », « @attendre 2 », « @dire C'est fait. ») : joues aussitot,
 *   sans l'IA. Un
 *   scenario qui ne contient que des gestes du telephone est copie sur le
 *   telephone et s'y joue seul, meme sans le PC ;
 * - etapes en langage naturel (« Tesla : lancer la climatisation ») : l'agent
 *   choisit les bons outils au moment de les jouer.
 */
export type Routine = { name: string; triggers: string[]; steps: string[]; silent?: boolean }

const DATA = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis")
const FILE = join(DATA, "routines.json")

let cache: Routine[] | null = null
const watchers = new Set<() => void>()

/** Previent quand la liste change (le telephone recoit alors sa copie). */
export function onRoutinesChanged(listener: () => void): void {
  watchers.add(listener)
}

export function routines(): Routine[] {
  if (cache) return cache
  try {
    const parsed = JSON.parse(readFileSync(FILE, "utf8").replace(/^﻿/, ""))
    cache = Array.isArray(parsed) ? parsed : []
  } catch {
    cache = []
  }
  return cache
}

async function save(list: Routine[]) {
  cache = list
  await mkdir(dirname(FILE), { recursive: true })
  await writeFile(FILE, JSON.stringify(list, null, 2), "utf8")
  for (const w of watchers) {
    try {
      w()
    } catch {
      /* un abonne en echec ne bloque pas l'enregistrement */
    }
  }
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()

export async function saveRoutine(r: Routine): Promise<void> {
  const list = routines().filter((x) => norm(x.name) !== norm(r.name))
  list.push(r)
  await save(list)
}

export async function deleteRoutine(name: string): Promise<boolean> {
  const list = routines()
  const kept = list.filter((x) => norm(x.name) !== norm(name))
  if (kept.length === list.length) return false
  await save(kept)
  return true
}

export function findRoutine(name: string): Routine | null {
  return routines().find((x) => norm(x.name) === norm(name)) ?? null
}

/**
 * Phrases qui declenchent une routine. Son nom n'en fait partie que s'il forme
 * une vraie phrase, ou s'il n'y en a pas d'autre : sinon un scenario nomme
 * « coffre » partirait au moindre « ferme le coffre ».
 */
export function triggerPhrases(r: Routine): string[] {
  const named = r.name.trim().includes(" ") || !r.triggers.length
  return [...(named ? [r.name] : []), ...r.triggers].filter((t) => norm(t).length >= 4)
}

/** Mots de politesse ou d'appel, sans effet sur le sens d'un ordre. */
const FILLERS = /\b(?:jarvis|s il te plait|s il vous plait|stp|svp|est ce que tu peux|peux tu|tu peux|pourrais tu|maintenant|vas y|merci)\b/g

/**
 * Routine reconnue dans ce que monsieur vient de dire. Une routine reflechie
 * se contente de contenir sa phrase (l'agent juge ensuite). Un scenario a
 * gestes directs, joue sans reflexion, exige que la phrase dite soit pour
 * l'essentiel la phrase declencheuse.
 */
export function matchRoutine(text: string): Routine | null {
  const said = norm(text)
  const bare = said.replace(FILLERS, " ").replace(/\s+/g, " ").trim()
  const words = bare ? bare.split(" ").length : 0
  let loose: Routine | null = null
  for (const r of routines()) {
    const direct = isDirect(r)
    for (const t of triggerPhrases(r)) {
      const n = norm(t)
      if (bare === n) return r
      if (!n.includes(" ") || !` ${said} `.includes(` ${n} `)) continue
      if (!direct) loose ??= r
      else if (n.split(" ").length >= 0.7 * words) return r
    }
  }
  return loose
}

// ---------------------------------------------------------------- gestes directs

export type DirectStep = { kind: "tel" | "pc" | "attendre" | "dire"; arg: string }

const DIRECT = /^@(tel|pc|attendre|dire)\s+(.+)$/i

/** Lit une etape directe (« @tel ouvrir Tesla ») ; null pour une etape en langage naturel. */
export function parseStep(step: string): DirectStep | null {
  const m = DIRECT.exec(step.trim())
  if (!m) return null
  const k = m[1].toLowerCase() as DirectStep["kind"]
  const arg = m[2].trim()
  if (k === "tel") {
    const action = (arg.split(/\s+/)[0] ?? "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "")
    return PHONE_ACTIONS.has(action) ? { kind: "tel", arg } : null
  }
  if (k === "pc") return /^[a-z][\w-]*(\s|$)/i.test(arg) ? { kind: "pc", arg } : null
  if (k === "attendre") return /^\d+([.,]\d+)?$/.test(arg) ? { kind: "attendre", arg: arg.replace(",", ".") } : null
  return { kind: "dire", arg }
}

/** Actions du telephone acceptees dans un scenario (celles de `jarvis-ui telephone`). */
const PHONE_ACTIONS = new Set(
  "ouvrir lancer coulisses toucher appui-long ecrire defiler glisser retour revenir accueil recents volet verrouiller media lien itineraire navigation alarme minuteur lampe volume ne-pas-deranger reglage copier attendre repondre ouvrir-notif".split(" ")
)

/** Gestes qui engagent : jamais dans un scenario joue sans confirmation. */
const SENSITIVE = /^(?:appeler|call|sms)\b|d[ée]verrouill|d[ée]marr|\bpay|\bachat|\bvirement/i

/** Vrai si toutes les etapes sont des gestes directs (aucune reflexion necessaire). */
export function isDirect(r: Routine): boolean {
  return r.steps.length > 0 && r.steps.every((s) => parseStep(s) !== null)
}

/** Raison pour laquelle une etape directe est refusee a l'enregistrement, ou null. */
export function stepProblem(step: string): string | null {
  const m = DIRECT.exec(step.trim())
  if (!m) return step.trim().startsWith("@") ? `etape directe illisible : « ${step} »` : null
  const shown = step.trim().slice(1)
  if (/^(?:tel|pc)$/i.test(m[1]) && SENSITIVE.test(m[2].trim())) {
    return `« ${shown} » engage monsieur (appel, message, paiement, deverrouillage, demarrage) : pas de geste direct ; mets une etape en langage naturel (--etape) pour garder la confirmation`
  }
  if (!parseStep(step)) return `geste inconnu : « ${shown} » (actions du telephone : ${[...PHONE_ACTIONS].join(", ")})`
  return null
}

/** Scenarios que le telephone peut jouer seul : uniquement des gestes du telephone, des attentes et des phrases. */
export function phoneScenarios(): Routine[] {
  return routines().filter((r) => isDirect(r) && r.steps.every((s) => parseStep(s)!.kind !== "pc"))
}

/** Decoupe « ouvrir "Mon appli" --dans x » en arguments, guillemets compris. */
export function splitArgs(line: string): string[] {
  const out: string[] = []
  let cur = ""
  let quote = ""
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = ""
      else cur += ch
    } else if (ch === '"') quote = '"'
    else if (ch === "«") quote = "»"
    else if (ch === " ") {
      if (cur) out.push(cur.trim())
      cur = ""
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Commande de la passerelle d'interface, comme le ferait `jarvis-ui` en ligne de commande. */
async function uiCommand(command: string, args: string[]): Promise<{ ok: boolean; text: string }> {
  try {
    const bridge = JSON.parse(await readFile(join(DATA, "bin", "bridge.json"), "utf8")) as { port: number; token: string }
    const res = await fetch(`http://127.0.0.1:${bridge.port}/ui`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-jarvis-token": bridge.token },
      body: JSON.stringify({ command, args }),
      signal: AbortSignal.timeout(60_000)
    })
    const raw = await res.text()
    let text = raw
    try {
      text = String(JSON.parse(raw).message ?? raw)
    } catch {
      /* reponse en texte brut */
    }
    return { ok: res.ok, text: text.trim() }
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) }
  }
}

const FAILED = /^(?:introuvable|champ introuvable|aucun champ|geste refuse|action inconnue)/i
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Joue un scenario direct, sans l'IA. Renvoie null si tout s'est bien passe,
 * sinon l'etape qui a echoue et sa raison (l'agent prend alors le relais).
 */
export async function runDirect(
  r: Routine,
  deps: { phone: (action: string, args: string[], timeoutMs?: number) => Promise<{ ok: boolean; text: string }>; say: (text: string) => void }
): Promise<string | null> {
  // Un scenario qui travaille en coulisses ramene toujours monsieur ou il etait, qu'il aboutisse ou non.
  const backstage = r.steps.some((s) => /^@tel\s+coulisses\b/i.test(s.trim()))
  const explicit = r.steps.some((s) => /^@tel\s+revenir\b/i.test(s.trim()))
  try {
    return await playDirect(r, deps)
  } finally {
    if (backstage && !explicit) await deps.phone("revenir", [], 10_000).catch(() => null)
  }
}

/** Motif « [[ecran:expression]] » d'une phrase a dire : remplace par ce que l'expression trouve a l'ecran du telephone. */
const SCREEN_SLOT = /\[\[ecran:(.+?)\]\]/g

async function playDirect(
  r: Routine,
  deps: { phone: (action: string, args: string[], timeoutMs?: number) => Promise<{ ok: boolean; text: string }>; say: (text: string) => void }
): Promise<string | null> {
  for (let i = 0; i < r.steps.length; i++) {
    const step = parseStep(r.steps[i])
    if (!step) return `etape ${i + 1} illisible`
    if (step.kind === "attendre") {
      await sleep(Math.min(20, Math.max(0.1, Number(step.arg) || 1)) * 1000)
      continue
    }
    if (step.kind === "dire") {
      let text = step.arg
      if (/\[\[ecran:/.test(text)) {
        // La valeur peut mettre quelques secondes a s'afficher : on relit l'ecran jusqu'a la trouver.
        const until = Date.now() + 7000
        for (;;) {
          const screen = (await deps.phone("ecran", [], 20_000)).text
          let missing = false
          text = step.arg.replace(SCREEN_SLOT, (_all, pattern: string) => {
            let found: RegExpExecArray | null = null
            try {
              found = new RegExp(pattern, "i").exec(screen)
            } catch {
              found = null
            }
            if (!found) {
              missing = true
              return ""
            }
            return found[1] || found[0]
          })
          if (!missing) break
          if (Date.now() > until) return `etape ${i + 1} : valeur introuvable a l'ecran (${step.arg})`
          await sleep(400)
        }
      }
      deps.say(text)
      continue
    }
    const [action, ...args] = splitArgs(step.arg)
    if (step.kind === "pc") {
      const result = await uiCommand(action, args)
      if (!result.ok) return `etape ${i + 1} (${step.arg}) : ${result.text.slice(0, 160)}`
      continue
    }
    // Telephone : un element a toucher peut mettre quelques secondes a apparaitre.
    const patient = /^(?:toucher|appui-long|ecrire)$/i.test(action)
    const until = Date.now() + 9000
    let result = { ok: false, text: "" }
    for (;;) {
      result = await deps.phone(action, args, 30_000)
      const head = result.text.split("\n")[0] ?? ""
      if (result.ok && FAILED.test(head)) result = { ok: false, text: head }
      if (result.ok || !patient || Date.now() > until || /injoignable|inactif|delai depasse/.test(result.text)) break
      await sleep(400)
    }
    if (!result.ok) return `etape ${i + 1} (${step.arg}) : ${result.text.split("\n")[0].slice(0, 160)}`
  }
  return null
}

/** Consigne jointe a la demande pour que l'agent joue la routine. */
export function routineHint(r: Routine): string {
  const steps = r.steps
    .map((s, i) => {
      const d = parseStep(s)
      const shown = d?.kind === "tel" ? `commande exacte : jarvis telephone ${d.arg}` : d?.kind === "pc" ? `commande exacte : jarvis ${d.arg}` : d?.kind === "attendre" ? `attendre ${d.arg} s` : d?.kind === "dire" ? `dire « ${d.arg} »` : s
      return `${i + 1}) ${shown}`
    })
    .join(" ")
  return `[routine « ${r.name} » : execute ces etapes dans l'ordre, sans redemander confirmation sauf pour un geste irreversible, puis resume en une phrase : ${steps}${r.silent ? " ; reponse la plus breve possible" : ""}]`
}

export function describeRoutines(): string {
  const list = routines()
  if (!list.length) return "Aucun scenario ni routine."
  return list
    .map((r) => `${r.name} [${isDirect(r) ? "scenario instantane" : "routine reflechie"}] (phrases : ${triggerPhrases(r).join(", ")}) : ${r.steps.join(" ; ")}`)
    .join("\n")
}
