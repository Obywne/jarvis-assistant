import { randomInt } from "node:crypto"
import { createSocket, type Socket } from "node:dgram"
import { request } from "node:https"
import { hostname, networkInterfaces } from "node:os"
import type { TLSSocket } from "node:tls"
import { checkDigits, derToPem, fingerprintOf } from "./tls"

/**
 * Appairage entre postes JARVIS, sans fichier ni cle a manipuler.
 *
 * Sur le JARVIS principal, l'utilisateur demande un code (« Jarvis, appaire un
 * appareil »). Huit chiffres, valables dix minutes, cinq essais : six chiffres
 * secrets, puis deux chiffres de controle lies au certificat du principal.
 * Sur l'autre poste, l'assistant de premier demarrage trouve le principal sur
 * le reseau local, l'utilisateur tape le code, et le principal remet la cle
 * d'acces.
 *
 * Tout passe par une liaison chiffree (TLS). Le poste qui rejoint verifie les
 * chiffres de controle AVANT d'envoyer le code : si quelqu'un s'interpose avec
 * son propre certificat, ils ne correspondent pas (une chance sur cent) et rien
 * n'est envoye. Le certificat du principal est ensuite retenu : c'est le seul
 * que ce poste acceptera.
 *
 * Decouverte : le poste qui cherche envoie « JARVIS? » en diffusion UDP ; un
 * principal ne repond QUE pendant qu'un code est en cours, pour ne pas
 * s'annoncer en permanence sur le reseau.
 */

/** Port de la liaison chiffree du reseau local. */
export const SECURE_PORT = Number(process.env.JARVIS_SECURE_PORT) || 8779
const DISCOVERY_PORT = 8776
const CODE_TTL_MS = 10 * 60_000
const MAX_TRIES = 5
const QUESTION = "JARVIS?"
const SECRET_DIGITS = 6
export const CODE_DIGITS = SECRET_DIGITS + 2

/* ------------------------------------------------------------------ */
/* Cote principal                                                       */
/* ------------------------------------------------------------------ */

let current: { code: string; until: number; tries: number } | null = null
let responder: Socket | null = null
let stopTimer: NodeJS.Timeout | null = null

function active(): boolean {
  if (current && Date.now() > current.until) current = null
  return current !== null
}

/** Arrete d'accepter des appairages et de repondre aux recherches. */
export function stopPairing(): void {
  current = null
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = null
  try {
    responder?.close()
  } catch {
    /* deja ferme */
  }
  responder = null
}

function startResponder(): void {
  if (responder) return
  const socket = createSocket({ type: "udp4", reuseAddr: true })
  socket.on("error", () => {
    // Port pris ou diffusion bloquee : l'appairage reste possible par l'adresse.
    try {
      socket.close()
    } catch {
      /* ignore */
    }
    if (responder === socket) responder = null
  })
  socket.on("message", (message, from) => {
    if (!active() || message.toString("utf8").trim() !== QUESTION) return
    const answer = JSON.stringify({ jarvis: 1, name: hostname(), port: SECURE_PORT })
    socket.send(answer, from.port, from.address, () => {})
  })
  socket.bind(DISCOVERY_PORT)
  responder = socket
}

/**
 * Ouvre une fenetre d'appairage et renvoie son code. `fingerprint` : empreinte
 * du certificat de ce poste, pour les chiffres de controle.
 */
export function startPairing(fingerprint: string): { code: string; minutes: number } {
  const secret = String(randomInt(0, 10 ** SECRET_DIGITS)).padStart(SECRET_DIGITS, "0")
  const code = secret + checkDigits(fingerprint, secret)
  current = { code, until: Date.now() + CODE_TTL_MS, tries: 0 }
  startResponder()
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = setTimeout(stopPairing, CODE_TTL_MS + 1000)
  return { code, minutes: CODE_TTL_MS / 60_000 }
}

/**
 * Verifie un code presente par un autre poste. Un code ne sert qu'une fois ;
 * apres cinq erreurs, il est annule et il faut en demander un autre.
 */
export function redeemCode(given: string): "ok" | "wrong" | "closed" {
  if (!active() || !current) return "closed"
  const clean = String(given ?? "").replace(/\D/g, "")
  if (clean.length === current.code.length && clean === current.code) {
    stopPairing()
    return "ok"
  }
  current.tries += 1
  if (current.tries >= MAX_TRIES) stopPairing()
  return "wrong"
}

/* ------------------------------------------------------------------ */
/* Cote poste qui rejoint                                               */
/* ------------------------------------------------------------------ */

export type FoundMain = { name: string; address: string; port: number }

/** Adresses de diffusion des reseaux locaux de ce poste. */
function broadcastTargets(): string[] {
  const targets = new Set(["255.255.255.255"])
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue
      const ip = addr.address.split(".").map(Number)
      const mask = addr.netmask.split(".").map(Number)
      targets.add(ip.map((part, i) => (part & mask[i]) | (~mask[i] & 255)).join("."))
    }
  }
  return [...targets]
}

/** Cherche les JARVIS principaux en cours d'appairage sur le reseau local. */
export function discoverMains(waitMs = 2500): Promise<FoundMain[]> {
  return new Promise((resolve) => {
    const found = new Map<string, FoundMain>()
    const socket = createSocket({ type: "udp4", reuseAddr: true })
    const finish = () => {
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      resolve([...found.values()])
    }
    socket.on("error", finish)
    socket.on("message", (message, from) => {
      try {
        const parsed = JSON.parse(message.toString("utf8"))
        if (parsed?.jarvis !== 1) return
        // Un meme poste repond par chacune de ses cartes reseau : on ne garde que la premiere reponse.
        const name = String(parsed.name ?? "JARVIS").slice(0, 40)
        const port = Number(parsed.port) || SECURE_PORT
        const key = name + ":" + port
        if (!found.has(key)) found.set(key, { name, address: from.address, port })
      } catch {
        /* autre trafic */
      }
    })
    socket.bind(() => {
      try {
        socket.setBroadcast(true)
      } catch {
        /* diffusion indisponible */
      }
      const question = Buffer.from(QUESTION)
      const ask = () => {
        for (const target of broadcastTargets()) socket.send(question, DISCOVERY_PORT, target, () => {})
        // Meme PC (essais) ou diffusion filtree : la boucle locale repond aussi.
        socket.send(question, DISCOVERY_PORT, "127.0.0.1", () => {})
      }
      ask()
      setTimeout(ask, 700)
      setTimeout(finish, waitMs)
    })
  })
}

export type PairRole = "client" | "connector"
export type PairAnswer =
  | {
      ok: true
      /** Adresse chiffree du principal (https://...). */
      url: string
      /** Certificat du principal, a epingler : le seul que ce poste acceptera. */
      cert: string
      token?: string
      agentToken?: string
      name: string
    }
  | { ok: false; error: string }

/**
 * Presente le code au JARVIS principal ; en retour, la cle d'acces et son
 * certificat. `ownCert` : certificat de ce poste, pour un connecteur (le
 * principal l'epinglera a son tour).
 */
export function pairWith(address: string, code: string, role: PairRole, ownCert?: string): Promise<PairAnswer> {
  // « 192.168.1.50 », « 192.168.1.50:8779 » ou « https://... » : on tolere les trois.
  const clean = address.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "")
  const [host, givenPort] = clean.split(":")
  const port = Number(givenPort) || SECURE_PORT
  const digits = code.replace(/\D/g, "")
  if (!host) return Promise.resolve({ ok: false, error: "Adresse du JARVIS principal manquante." })
  if (digits.length !== CODE_DIGITS) return Promise.resolve({ ok: false, error: `Le code comporte ${CODE_DIGITS} chiffres.` })
  const secret = digits.slice(0, SECRET_DIGITS)
  const body = JSON.stringify({ code: digits, role, name: hostname(), ...(ownCert ? { cert: ownCert } : {}) })

  return new Promise((resolve) => {
    let serverCert = ""
    let settled = false
    const done = (answer: PairAnswer) => {
      if (settled) return
      settled = true
      resolve(answer)
    }
    const req = request(
      {
        host,
        port,
        path: "/pair",
        method: "POST",
        timeout: 8000,
        // Certificat inconnu a ce stade : il est authentifie juste apres, par les chiffres de controle.
        rejectUnauthorized: false,
        agent: false,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) }
      },
      (res) => {
        let out = ""
        res.setEncoding("utf8")
        res.on("data", (chunk) => (out += chunk))
        res.on("end", () => {
          try {
            const parsed = JSON.parse(out)
            // Un poste client recoit la cle de controle ; un connecteur, seulement celle de son agent.
            const token = typeof parsed?.token === "string" ? parsed.token : undefined
            const agentToken = typeof parsed?.agentToken === "string" ? parsed.agentToken : undefined
            if (parsed?.ok === true && (token || agentToken)) {
              done({ ok: true, url: `https://${host}:${port}`, cert: serverCert, token, agentToken, name: String(parsed.name ?? "JARVIS") })
            } else {
              done({ ok: false, error: String(parsed?.error ?? "Le JARVIS principal a refusé.") })
            }
          } catch {
            done({ ok: false, error: "Réponse inattendue : est-ce bien l'adresse d'un JARVIS ?" })
          }
        })
      }
    )
    // Rien n'est envoye avant d'avoir verifie a qui l'on parle : le certificat
    // presente doit donner les chiffres de controle du code.
    req.on("socket", (socket) => {
      socket.once("secureConnect", () => {
        try {
          const raw = (socket as TLSSocket).getPeerCertificate(true).raw
          serverCert = derToPem(raw)
          if (checkDigits(fingerprintOf(serverCert), secret) !== digits.slice(SECRET_DIGITS)) {
            done({ ok: false, error: "Code incorrect. Vérifiez les chiffres affichés sur le JARVIS principal." })
            req.destroy()
            return
          }
          req.end(body)
        } catch {
          done({ ok: false, error: "Liaison chiffrée impossible avec ce poste." })
          req.destroy()
        }
      })
    })
    req.on("timeout", () => req.destroy(new Error("délai dépassé")))
    req.on("error", () =>
      done({ ok: false, error: "JARVIS principal injoignable. Vérifiez qu'il est allumé, sur le même réseau, et qu'un code d'appairage est en cours." })
    )
  })
}
