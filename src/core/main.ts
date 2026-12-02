import { DATA } from "./env"
import { join } from "node:path"
import { hostname } from "node:os"
import type { JarvisEvent } from "../shared/types"
import { Alarms } from "../main/alarms"
import { setForgeEmitter } from "../main/forge"
import { MobileServer } from "../main/mobile"
import { notify } from "../main/notify"
import { startTodoReminders, stopTodoReminders } from "../main/todo"
import { remoteScreenshot } from "../main/remote"
import { JarvisSession } from "../main/session"
import { synthesize } from "../main/tts"
import { tuneNetwork } from "../main/network"
import { UiBridge } from "../main/ui"
import { watchGate } from "../main/gate-cam"
import { deviceUrl } from "../main/mobile"
import { RemoteSentinel, type Sentinel } from "../main/sentinel"

/**
 * Coeur de JARVIS, sans ecran : le cerveau, la memoire, les alarmes, la voix
 * et le serveur auquel tous les appareils se connectent (telephone, PC,
 * tablette). Tourne sous Node seul, sur le serveur de la maison.
 *
 * Les appareils sont des clients : ils affichent, ecoutent et agissent
 * localement ; le coeur decide et parle.
 *
 * Variables : JARVIS_DATA (dossier de donnees), JARVIS_BIND (adresse
 * d'ecoute), JARVIS_PORT, JARVIS_BRAIN=0 pour demarrer sans le cerveau.
 */
const noEmDash = (text: string) => text.replace(/\s*\u2014\s*/g, ", ")
const log = (...parts: unknown[]) => console.log(new Date().toISOString(), "[coeur]", ...parts)

let mobile: MobileServer | null = null
let session: JarvisSession | null = null
let bridge: UiBridge | null = null
/** La sentinelle est celle du PC JARVIS (sa webcam) : le coeur lui transmet les ordres. */
const sentinel = new RemoteSentinel()

function emit(raw: JarvisEvent) {
  let event = raw
  if (event.type === "assistant_delta") event = { ...event, delta: noEmDash(event.delta) }
  else if (event.type === "assistant_end") event = { ...event, text: noEmDash(event.text) }
  else if (event.type === "notice") event = { ...event, message: noEmDash(event.message) }
  else if (event.type === "ack") event = { ...event, text: noEmDash(event.text) }
  else if (event.type === "panel_show") event = { ...event, panel: JSON.parse(JSON.stringify(event.panel).replace(/\s*\u2014\s*/g, " - ")) }
  mobile?.broadcast(event)
  if (event.type === "notice") log(event.level, event.message)
  if (event.type === "alarm_alert") void notify(event.label, { title: "Alarme JARVIS", priority: 5, tags: ["alarm_clock"] })
}

async function main() {
  tuneNetwork()
  log(`demarrage sur ${hostname()} (${process.platform}), donnees : ${DATA}`)

  const alarms = new Alarms(join(process.env.APPDATA!, "jarvis", "jarvis-alarms.json"), emit)
  await alarms.load()
  // Liste de choses a faire : rappel du matin et taches a heure dite, en notification sur le telephone.
  startTodoReminders((reminder) => void notify(reminder.message, { title: reminder.title, tags: ["memo"] }))

  const brain = process.env.JARVIS_BRAIN !== "0"
  if (brain) {
    // Passerelle des commandes : le cerveau y appelle ses outils (liste, lieux, telephone, alarmes...) par le
    // serveur MCP qu'elle ecrit a cote d'elle. Les commandes propres a l'ecran d'un PC n'y ont pas cours.
    bridge = new UiBridge(emit, undefined, undefined, alarms)
    await bridge.start().catch((error) => log("passerelle des commandes indisponible :", error instanceof Error ? error.message : String(error)))
    session = new JarvisSession(join(process.env.APPDATA!, "jarvis", "jarvis-session.json"))
    session.attach(emit)
    session.setAlarms(alarms)
    session.setSentinel(sentinel as unknown as Sentinel)
  }

  const offline = async () => emit({ type: "notice", level: "error", message: "Cerveau indisponible sur le coeur pour le moment." })
  mobile = new MobileServer(
    async (text, voice, phone) => {
      if (!session) return offline()
      if (phone) await session.sendFromPhone(text)
      else await session.send(text, voice === true)
    },
    () => {
      void session?.interrupt()
      emit({ type: "halt" })
    },
    synthesize,
    () => remoteScreenshot().catch(() => null)
  )
  const url = await mobile.start()
  log(url ? `serveur des appareils en ecoute : ${url.replace(/k=.*/, "k=***")}` : "serveur des appareils NON demarre (aucune adresse d'ecoute)")

  setForgeEmitter(emit)
  // Camera du portail : chaque detection devient une notification (photo, bouton du direct) et un message sur l'ecran du PC.
  watchGate(async (text, type, photo) => {
    const live = deviceUrl("/portail")
    const visitor = /visitor|call|bell|ring/i.test(type)
    emit({ type: "notice", level: "info", message: `Portail : ${text}` })
    await notify(text, { title: "Portail", priority: visitor ? 5 : 4, tags: ["door"], ...(photo ? { image: photo } : {}), ...(live ? { actions: [{ label: "Voir en direct", url: live, kind: "view" as const }] } : {}) })
  }, (line) => log(line))
  // Boutons des alertes de la sentinelle (photo envoyee par le PC JARVIS).
  mobile.setActionHandler(async (action) => {
    if (action === "sentinel-off") return sentinel.disarm()
    if (action === "deter") return sentinel.deter()
    return "Action indisponible sur le serveur."
  })
  mobile.setScenarioHandler((name) => emit({ type: "notice", level: "info", message: `Scénario « ${name} » joué sur le téléphone.` }))
  mobile.setLocalHandler((said) => emit({ type: "notice", level: "info", message: `Fait sur le téléphone : « ${said} ».` }))
  mobile.setWarmHandler(() => session?.touch())
  mobile.setContextHandler(async (event, detail) => {
    session?.setPhoneContext(event, detail)
    if (event === "home_arrive") {
      // De retour a la maison : la sentinelle du PC (et du PC fixe) se desarme, si elle etait armee.
      const armed = await sentinel.refresh().catch(() => null)
      if (armed && (armed.local || armed.fix)) emit({ type: "notice", level: "info", message: `Retour a la maison detecte : ${await sentinel.disarm()}` })
      const { findRoutine } = await import("../main/routines")
      const routine = findRoutine("arrivee maison") ?? findRoutine("retour maison")
      if (routine) void session?.runRoutine(routine)
    }
  })

  if (session) {
    try {
      await session.start()
      log("cerveau connecte")
    } catch (error) {
      log("cerveau indisponible :", error instanceof Error ? error.message : String(error))
      emit({ type: "state", status: "error" })
    }
  } else {
    emit({ type: "state", status: "idle" })
    log("demarre sans cerveau (JARVIS_BRAIN=0)")
  }

  const stop = () => {
    log("arret")
    alarms.stop()
    stopTodoReminders()
    mobile?.stop()
    bridge?.stop()
    void session?.stop()
    setTimeout(() => process.exit(0), 300)
  }
  process.on("SIGTERM", stop)
  process.on("SIGINT", stop)
}

process.on("unhandledRejection", (reason) => log("erreur non geree :", reason instanceof Error ? reason.message : String(reason)))
process.on("uncaughtException", (error) => log("exception :", error.message))

void main()
