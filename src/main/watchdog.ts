/**
 * Surveillance : veille sur des URLs ou services et notifie si changement.
 *
 * Chaque cible est verifiee periodiquement. Si le statut HTTP change,
 * si le contenu change, ou si le service tombe, JARVIS alerte.
 */

export type WatchTarget = {
  id: string
  label: string
  url: string
  intervalMs: number
  lastStatus?: number
  lastHash?: string
  lastCheck?: number
  alertOnChange: boolean
  alertOnDown: boolean
}

export type WatchAlert = {
  targetId: string
  label: string
  type: "down" | "up" | "changed" | "error"
  message: string
  at: number
}

const targets: WatchTarget[] = []
const alerts: WatchAlert[] = []
const timers = new Map<string, ReturnType<typeof setInterval>>()
let onAlert: ((alert: WatchAlert) => void) | null = null

function simpleHash(text: string): string {
  let hash = 0
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0
  }
  return hash.toString(36)
}

async function check(target: WatchTarget): Promise<void> {
  try {
    const res = await fetch(target.url, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "JARVIS-Watchdog/1.0" }
    })

    const body = await res.text()
    const hash = simpleHash(body)
    const now = Date.now()

    if (target.lastStatus !== undefined && target.lastStatus >= 400 && res.status < 400) {
      pushAlert(target, "up", `${target.label} est de retour (${res.status})`)
    }

    if (target.alertOnDown && res.status >= 400 && (target.lastStatus === undefined || target.lastStatus < 400)) {
      pushAlert(target, "down", `${target.label} est DOWN (${res.status})`)
    }

    if (target.alertOnChange && target.lastHash && target.lastHash !== hash) {
      pushAlert(target, "changed", `${target.label} a change`)
    }

    target.lastStatus = res.status
    target.lastHash = hash
    target.lastCheck = now
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (target.alertOnDown && (target.lastStatus === undefined || target.lastStatus < 400)) {
      pushAlert(target, "error", `${target.label} injoignable : ${msg}`)
    }
    target.lastStatus = 0
    target.lastCheck = Date.now()
  }
}

function pushAlert(target: WatchTarget, type: WatchAlert["type"], message: string) {
  const alert: WatchAlert = {
    targetId: target.id,
    label: target.label,
    type,
    message,
    at: Date.now()
  }
  alerts.unshift(alert)
  if (alerts.length > 100) alerts.pop()
  onAlert?.(alert)
}

export function addWatch(target: WatchTarget): void {
  removeWatch(target.id)
  targets.push(target)
  void check(target)
  timers.set(target.id, setInterval(() => void check(target), target.intervalMs))
}

export function removeWatch(id: string): void {
  const timer = timers.get(id)
  if (timer) clearInterval(timer)
  timers.delete(id)
  const idx = targets.findIndex((t) => t.id === id)
  if (idx >= 0) targets.splice(idx, 1)
}

export function listWatches(): WatchTarget[] {
  return [...targets]
}

export function getAlerts(limit = 20): WatchAlert[] {
  return alerts.slice(0, limit)
}

export function setAlertHandler(handler: (alert: WatchAlert) => void): void {
  onAlert = handler
}

export function stopAll(): void {
  for (const timer of timers.values()) clearInterval(timer)
  timers.clear()
}
