import { mkdir, readFile, statfs, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { JarvisEvent } from "../shared/types"
import { euros, subscriptions } from "./bills"
import { birthdayMessage, birthdaysFrom, smsLink } from "./birthdays"
import { briefing } from "./briefing"
import { events } from "./calendar"
import { mailSummary } from "./mailsummary"
import { actionUrl } from "./mobile"
import { mapsLink, notify, type NotifyAction } from "./notify"
import { PARCEL_LABEL, parcels } from "./packages"
import { gameName, remoteGames, remoteStatus } from "./remote"
import { checkPrices, priceEuros } from "./prices"
import type { Alarms } from "./alarms"
import { saveToday } from "./journal"
import { deviceLabel, scan as scanNetwork } from "./netguard"
import { ARRIVAL_MARGIN_MIN, getHome, tripTo, type Trip } from "./travel"
import { getLocation } from "./weather"
import { setAlertHandler } from "./watchdog"

const MIN = 60_000
const DAY = 86_400_000
const STATE = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "state.json")

type Upcoming = { title: string; start: number; location?: string }
type Daily = {
  briefed?: string
  summarized?: string
  bills?: string
  gameWeek?: string
  journal?: string
  wakePlan?: string
  parcels?: Record<string, string>
  birthdays?: Record<string, string>
  renewals?: Record<string, string>
}
type Item = { text: string; level: "info" | "error"; push: boolean; actions?: NotifyAction[]; title?: string; pushText?: string }

const today = () => new Date().toLocaleDateString("sv-SE")
const hour = () => new Date().getHours()
const hhmm = (at: number) => new Date(at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")

/**
 * JARVIS prend la parole de lui-meme : briefing du matin, heure de depart pour
 * un rendez-vous, anniversaires, pluie, colis, renouvellements d'abonnement,
 * disque, batterie, pannes surveillees, resume des mails du soir. Tout part
 * aussi sur l'iPhone. Pendant une partie sur le PC fixe, l'accessoire se tait.
 */
export class Proactive {
  private readonly last = new Map<string, number>()
  private readonly timers: ReturnType<typeof setInterval>[] = []
  private readonly announced = new Set<string>()
  private readonly trips = new Map<string, Trip | null>()
  private queue: Item[] = []
  private upcoming: Upcoming[] = []
  private calendarOffUntil = 0
  private cpuHigh = 0
  private memHigh = 0
  private batteryStage = 0
  private away = false
  private firstTick = true
  private daily: Daily = {}
  private running = false
  private gaming = false
  private snoozeUntil = 0
  private alarms: Alarms | null = null

  setAlarms(alarms: Alarms) {
    this.alarms = alarms
  }

  constructor(
    private readonly emit: (event: JarvisEvent) => void,
    private readonly busy: () => boolean,
    /** Secondes depuis la derniere action clavier/souris. */
    private readonly idle: () => number
  ) {}

  async start() {
    try {
      this.daily = JSON.parse((await readFile(STATE, "utf8")).replace(/^\uFEFF/, ""))
    } catch {
      this.daily = {}
    }
    setAlertHandler((alert) =>
      this.alert(`watch:${alert.targetId}:${alert.type}`, `Monsieur, ${alert.message}.`, alert.type === "up" ? "info" : "error", 5 * MIN)
    )
    this.timers.push(setInterval(() => void this.tick(), 30_000))
    this.timers.push(setInterval(() => void this.disk(), 10 * MIN))
    this.timers.push(setInterval(() => void this.rain(), 15 * MIN))
    this.timers.push(setInterval(() => void this.loadCalendar(), 5 * MIN))
    this.timers.push(setInterval(() => void this.parcels(), 20 * MIN))
    this.timers.push(setInterval(() => void this.checkGaming(), MIN))
    this.timers.push(setInterval(() => void this.prices(), 3 * 60 * MIN))
    this.timers.push(setInterval(() => void this.network(), 10 * MIN))
    setTimeout(() => void this.network(), 90_000)
    setTimeout(() => {
      void this.disk()
      void this.rain()
      void this.loadCalendar()
      void this.parcels()
      void this.checkGaming()
    }, 30_000)
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer)
  }

  /** Bouton « Silence 1 h » : plus de notifications non urgentes pendant une heure. */
  snooze(minutes = 60): string {
    this.snoozeUntil = Date.now() + minutes * MIN
    return `Notifications non urgentes coupees pendant ${minutes} minutes.`
  }

  private present() {
    return this.idle() < 180
  }

  private async save() {
    try {
      await mkdir(join(STATE, ".."), { recursive: true })
      await writeFile(STATE, JSON.stringify(this.daily, null, 2), "utf8")
    } catch {
      /* ignore */
    }
  }

  metrics(cpu: number, mem: number) {
    this.cpuHigh = cpu > 0.9 ? this.cpuHigh + 1 : 0
    this.memHigh = mem > 0.92 ? this.memHigh + 1 : 0
    if (this.cpuHigh === 90) {
      this.alert("cpu", "Monsieur, le processeur est sature depuis trois minutes. Je peux chercher le coupable si vous le souhaitez.", "error", 30 * MIN, { push: false })
    }
    if (this.memHigh === 30) this.alert("mem", "Monsieur, la memoire vive est presque pleine.", "error", 30 * MIN, { push: false })
  }

  battery(level: number, charging: boolean) {
    if (level < 0) return
    if (charging) {
      this.batteryStage = 0
      return
    }
    const pct = Math.round(level * 100)
    if (pct <= 5 && this.batteryStage < 2) {
      this.batteryStage = 2
      this.alert("battery", `Monsieur, batterie critique : ${pct} %. Branchez le chargeur sans tarder.`, "error", 0)
    } else if (pct <= 15 && this.batteryStage < 1) {
      this.batteryStage = 1
      this.alert("battery", `Monsieur, il ne reste que ${pct} % de batterie.`, "info", 0)
    }
  }

  private async checkGaming() {
    const status = await remoteStatus().catch(() => null)
    const now = Boolean(status?.gaming)
    if (now !== this.gaming) {
      this.gaming = now
      this.emit({ type: "notice", level: "info", message: now ? `Mode jeu active (${gameName(status?.game)}) : je me fais discret, monsieur.` : "Fin de partie : mode jeu desactive." })
    }
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      await this.appointments()

      const idle = this.idle()
      const back = (this.away && idle < 60) || (this.firstTick && idle < 60)
      if (idle >= 20 * 60) this.away = true
      if (idle < 60) this.away = false
      this.firstTick = false

      const h = hour()
      if (back && h >= 5 && h < 12 && this.daily.briefed !== today() && !this.busy() && !this.gaming) {
        this.daily.briefed = today()
        void this.save()
        await this.speakBriefing()
      }
      if (h >= 19 && this.daily.summarized !== today()) {
        this.daily.summarized = today()
        void this.save()
        await this.eveningSummary()
      }
      if (h >= 8) await this.birthdays()
      if (h >= 20 && this.daily.journal !== today()) {
        this.daily.journal = today()
        void this.save()
        await saveToday().catch(() => {})
      }
      if (h >= 21 && this.daily.wakePlan !== today()) {
        this.daily.wakePlan = today()
        void this.save()
        await this.planWake()
      }
      if (new Date().getDay() === 0 && h >= 20 && this.daily.gameWeek !== today()) {
        this.daily.gameWeek = today()
        void this.save()
        await this.weeklyGames()
      }
      if (h >= 9 && this.daily.bills !== today()) {
        this.daily.bills = today()
        void this.save()
        await this.renewals()
      }
      this.flush()
    } finally {
      this.running = false
    }
  }

  /** Rappel de depart (trajet calcule) ou, faute d'adresse, rappel 15 minutes avant. */
  private async appointments() {
    const now = Date.now()
    const home = await getHome()
    for (const event of this.upcoming) {
      if (event.start <= now) continue
      const key = `cal:${event.title}:${event.start}`
      if (this.announced.has(key)) continue

      let trip: Trip | null = null
      if (home && event.location && event.start - now < 5 * 60 * MIN) {
        if (!this.trips.has(key)) this.trips.set(key, await tripTo(event.location).catch(() => null))
        trip = this.trips.get(key) ?? null
      }

      if (trip && event.location) {
        const leaveAt = event.start - (trip.minutes + ARRIVAL_MARGIN_MIN) * MIN
        if (now < leaveAt - 5 * MIN) continue
        this.announced.add(key)
        const late = now > leaveAt + 2 * MIN
        const text = late
          ? `Monsieur, vous devriez deja etre parti pour ${event.title} : ${trip.minutes} minutes de route, rendez-vous a ${hhmm(event.start)}.`
          : `Monsieur, partez dans ${Math.max(1, Math.round((leaveAt - now) / MIN))} minutes pour ${event.title} : ${trip.minutes} minutes de route, rendez-vous a ${hhmm(event.start)}.`
        this.alert(key, text, late ? "error" : "info", 0, {
          title: "Il est temps de partir",
          actions: [{ label: "Itinéraire", url: mapsLink(event.location) }]
        })
        continue
      }

      const minutes = (event.start - now) / MIN
      if (minutes <= 15) {
        this.announced.add(key)
        const m = Math.max(1, Math.round(minutes))
        this.alert(key, `Monsieur, ${event.title} dans ${m} minute${m > 1 ? "s" : ""}${event.location ? `, ${event.location}` : ""}.`, "info", 0, {
          actions: event.location ? [{ label: "Itinéraire", url: mapsLink(event.location) }] : undefined
        })
      }
    }
  }

  /** La veille au soir : rappel. Le jour meme : message pret a envoyer. */
  private async birthdays() {
    const seen = (this.daily.birthdays ??= {})
    try {
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const list = birthdaysFrom(await events(start, new Date(start.getTime() + 2 * DAY)))
      for (const b of list) {
        const isToday = b.day.getTime() === start.getTime()
        const stage = isToday ? "jour" : "veille"
        if (!isToday && hour() < 19) continue
        if (seen[b.key] === stage || (stage === "veille" && seen[b.key] === "jour")) continue
        seen[b.key] = stage
        void this.save()
        if (isToday) {
          const message = birthdayMessage(b.first)
          this.alert(`bday:${b.key}`, `Monsieur, c'est l'anniversaire de ${b.name} aujourd'hui. Je vous ai prepare un message.`, "info", 0, {
            title: `Anniversaire de ${b.first}`,
            actions: [{ label: "Envoyer le SMS", url: smsLink(message) }],
            pushText: `C'est l'anniversaire de ${b.name} aujourd'hui. Message propose : « ${message} »`
          })
        } else {
          this.alert(`bday:${b.key}:veille`, `Monsieur, demain c'est l'anniversaire de ${b.name}.`, "info", 0, { title: "Anniversaire demain" })
        }
      }
    } catch {
      /* agenda indisponible */
    }
  }

  /** Prelevement attendu dans les deux jours. */
  private async renewals() {
    const seen = (this.daily.renewals ??= {})
    try {
      for (const sub of await subscriptions(true)) {
        const days = Math.round((sub.next - Date.now()) / DAY)
        if (days < 0 || days > 2) continue
        const key = `${sub.merchant}:${new Date(sub.next).toDateString()}`
        if (seen[key]) continue
        seen[key] = today()
        const when = days === 0 ? "aujourd'hui" : days === 1 ? "demain" : "apres-demain"
        const amount = sub.amount === null ? "" : ` environ ${euros(sub.amount)}`
        this.alert(`renew:${key}`, `Monsieur, ${sub.merchant} devrait vous facturer${amount} ${when}.`, "info", 0, { title: "Prelevement a venir" })
      }
      void this.save()
    } catch {
      /* Gmail injoignable */
    }
  }

  /** Gardien du Wi-Fi : un appareil jamais vu sur le reseau de la maison. */
  private async network() {
    try {
      const { fresh, total, firstRun } = await scanNetwork()
      if (firstRun) {
        this.emit({ type: "notice", level: "info", message: `Gardien du Wi-Fi en place : ${total} appareils recenses comme reference.` })
        return
      }
      for (const device of fresh) {
        this.alert(
          `net:${device.mac}`,
          `Monsieur, un nouvel appareil s'est connecte au Wi-Fi : ${deviceLabel(device)} (${device.mac}).`,
          "error",
          0,
          { title: "Nouvel appareil sur le Wi-Fi", pushText: `${deviceLabel(device)}, adresse ${device.ip}. Si c'est le votre, dites « approuve les nouveaux appareils ».` }
        )
      }
    } catch {
      /* reseau indisponible */
    }
  }

  private async prices() {
    try {
      for (const { watch, before } of await checkPrices()) {
        this.alert(
          `price:${watch.url}:${watch.last}`,
          `Monsieur, le prix de ${watch.name} est passe de ${priceEuros(before)} a ${priceEuros(watch.last)}.`,
          "info",
          0,
          { title: "Baisse de prix", actions: [{ label: "Voir le produit", url: watch.url }] }
        )
      }
    } catch {
      /* sites indisponibles */
    }
  }

  /**
   * Reveil intelligent : si le premier rendez-vous de demain exige de partir
   * tot (trajet, pluie, une heure pour se preparer), un reveil anticipe est pose
   * avant le reveil habituel, et monsieur en est prevenu des ce soir.
   */
  private async planWake() {
    if (!this.alarms) return
    try {
      const now = new Date()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      const after = new Date(tomorrow.getTime() + DAY)
      const usual = this.alarms
        .list()
        .filter((a) => a.daily && /r[ée]veil/i.test(a.label) && a.at >= tomorrow.getTime() && a.at < after.getTime())
        .sort((a, b) => a.at - b.at)[0]
      if (!usual) return
      const first = (await events(tomorrow, after)).filter((e) => !e.allDay && e.location).sort((a, b) => a.start.getTime() - b.start.getTime())[0]
      if (!first?.location) return
      const trip = await tripTo(first.location)
      if (!trip) return

      let rainy = false
      const { lat, lon } = getLocation()
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=precipitation_probability_max&timezone=auto&forecast_days=2`,
        { signal: AbortSignal.timeout(8000) }
      ).catch(() => null)
      if (res?.ok) rainy = (((await res.json()) as { daily?: { precipitation_probability_max?: number[] } }).daily?.precipitation_probability_max?.[1] ?? 0) >= 50

      const PREP = 60
      const leave = first.start.getTime() - (trip.minutes + ARRIVAL_MARGIN_MIN + (rainy ? 10 : 0)) * MIN
      const wakeAt = leave - PREP * MIN
      if (wakeAt >= usual.at - 5 * MIN) return

      await this.alarms.add(wakeAt, `Réveil anticipé : ${first.title}`)
      const at = (t: number) => hhmm(t)
      this.alert(
        `wake:${today()}`,
        `Monsieur, demain ${first.title} à ${at(first.start.getTime())}, ${trip.minutes} minutes de route${rainy ? " sous la pluie" : ""}. Je vous réveillerai à ${at(wakeAt)} au lieu de ${at(usual.at)}.`,
        "info",
        0,
        { title: "Réveil avancé pour demain", actions: [{ label: "Itinéraire", url: mapsLink(first.location) }] }
      )
    } catch {
      /* agenda ou trajet indisponible */
    }
  }

  /** Dimanche soir : le temps de jeu de la semaine. */
  private async weeklyGames() {
    const games = await remoteGames(7).catch(() => null)
    if (!games?.length) return
    const total = games.reduce((s, g) => s + g.minutes, 0)
    const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`)
    const hottest = Math.max(0, ...games.map((g) => g.maxGpu ?? 0))
    this.alert(
      `games:${today()}`,
      `Monsieur, bilan de la semaine : ${fmt(total)} de jeu, dont ${fmt(games[0].minutes)} sur ${games[0].game}.${hottest ? ` La carte graphique a culminé à ${Math.round(hottest)} degrés.` : ""}`,
      "info",
      0,
      {
        title: "Bilan de jeu de la semaine",
        pushText: [...games.map((g) => `${g.game} : ${fmt(g.minutes)}`), ...(hottest ? [`GPU max : ${Math.round(hottest)} °C`] : [])].join("\n")
      }
    )
  }

  async speakBriefing() {
    try {
      const result = await briefing()
      const id = `brief_${Date.now()}`
      this.emit({ type: "panel_show", panel: result.panel })
      this.emit({ type: "assistant_start", id })
      this.emit({ type: "assistant_end", id, text: result.speech })
    } catch {
      /* briefing indisponible */
    }
  }

  private async eveningSummary() {
    try {
      const summary = await mailSummary(24)
      if (!summary.count) return
      if (Date.now() >= this.snoozeUntil) {
        void notify(summary.text, {
          title: `Resume du jour : ${summary.count} mail${summary.count > 1 ? "s" : ""} importants`,
          tags: ["email"],
          priority: this.gaming ? 2 : 3
        })
      }
      if (this.present() && hour() < 23 && !this.gaming) {
        const id = `mails_${Date.now()}`
        this.emit({ type: "panel_show", panel: summary.panel })
        this.emit({ type: "assistant_start", id })
        this.emit({ type: "assistant_end", id, text: summary.speech })
      }
    } catch {
      /* Gmail injoignable */
    }
  }

  private async parcels() {
    try {
      const list = await parcels(true)
      const seen = (this.daily.parcels ??= {})
      for (const parcel of list) {
        if (parcel.status !== "aujourdhui" && parcel.status !== "relais") continue
        if (seen[parcel.key] === parcel.status) continue
        seen[parcel.key] = parcel.status
        this.alert(`parcel:${parcel.key}:${parcel.status}`, `Monsieur, colis ${parcel.merchant} : ${PARCEL_LABEL[parcel.status]}.`, "info", 0, { title: "Colis" })
      }
      void this.save()
    } catch {
      /* Gmail injoignable */
    }
  }

  private async loadCalendar() {
    if (Date.now() < this.calendarOffUntil) return
    try {
      const now = new Date()
      const list = await events(now, new Date(now.getTime() + 6 * 60 * MIN))
      this.upcoming = list
        .filter((event) => !event.allDay)
        .map((event) => ({ title: event.title, start: event.start.getTime(), location: event.location }))
    } catch {
      this.calendarOffUntil = Date.now() + 60 * MIN
    }
  }

  private async disk() {
    try {
      const info = await statfs("C:\\")
      const free = info.bavail * info.bsize
      const total = info.blocks * info.bsize
      if (total > 0 && free / total < 0.08) {
        this.alert("disk", `Monsieur, il ne reste que ${Math.round(free / 1e9)} gigaoctets sur le disque C.`, "error", 12 * 60 * MIN)
      }
    } catch {
      /* ignore */
    }
  }

  private async rain() {
    const { lat, lon, city } = getLocation()
    try {
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
          `&current=precipitation&minutely_15=precipitation&forecast_minutely_15=6&timezone=auto`,
        { signal: AbortSignal.timeout(8000) }
      )
      if (!res.ok) return
      const data = (await res.json()) as {
        current?: { precipitation?: number }
        minutely_15?: { time?: string[]; precipitation?: number[] }
      }
      if ((data.current?.precipitation ?? 0) > 0.05) return
      const times = data.minutely_15?.time ?? []
      const values = data.minutely_15?.precipitation ?? []
      const now = Date.now()
      for (let i = 0; i < times.length; i++) {
        const at = new Date(times[i]).getTime()
        if (at <= now || (values[i] ?? 0) < 0.2) continue
        const minutes = Math.round((at - now) / MIN)
        if (minutes > 80) return
        const when = minutes <= 10 ? "dans quelques minutes" : `d'ici ${minutes} minutes`
        this.alert("rain", `Monsieur, la pluie est attendue a ${city} ${when}. Un parapluie serait judicieux.`, "info", 3 * 60 * MIN, { title: "Pluie" })
        return
      }
    } catch {
      /* hors ligne */
    }
  }

  private alert(
    key: string,
    text: string,
    level: "info" | "error",
    cooldown: number,
    options: { push?: boolean; actions?: NotifyAction[]; title?: string; pushText?: string } = {}
  ) {
    const now = Date.now()
    const previous = this.last.get(key)
    if (previous !== undefined && cooldown > 0 && now - previous < cooldown) return
    this.last.set(key, now)
    this.queue.push({ text, level, push: options.push ?? true, actions: options.actions, title: options.title, pushText: options.pushText })
    this.flush()
  }

  /**
   * A l'ecran toujours ; a voix haute si monsieur est la (sauf nuit et partie
   * en cours) ; sur l'iPhone dans tous les cas, discretement pendant un jeu ou
   * apres « Silence 1 h », sauf urgence.
   */
  private flush() {
    if (!this.queue.length || this.busy()) return
    const quiet = hour() >= 23 || hour() < 7
    const present = this.present()
    const snoozed = Date.now() < this.snoozeUntil
    const snoozeUrl = actionUrl("snooze")
    for (const item of this.queue) {
      const urgent = item.level === "error"
      this.emit({ type: "notice", level: item.level, message: item.text })
      if (!quiet && present && (!this.gaming || urgent)) this.emit({ type: "ack", text: item.text })
      if (!item.push || (snoozed && !urgent)) continue
      const actions = [...(item.actions ?? [])]
      if (!urgent && snoozeUrl) actions.push({ label: "Silence 1 h", url: snoozeUrl, kind: "http" })
      void notify(item.pushText ?? item.text.replace(/^Monsieur, /, ""), {
        title: item.title ?? "JARVIS",
        priority: urgent ? 4 : this.gaming ? 2 : 3,
        tags: [urgent ? "warning" : "bell"],
        actions
      })
    }
    this.queue = []
  }
}
