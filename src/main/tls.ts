import { createHash, X509Certificate } from "node:crypto"
import type { ClientRequest } from "node:http"
import type { TLSSocket } from "node:tls"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Chiffrement des echanges entre postes sur le reseau local.
 *
 * Chaque poste qui ecoute (JARVIS principal, connecteur) a son certificat, cree
 * une fois et garde sur ce PC. A l'appairage, l'autre poste le retient et
 * n'acceptera plus que lui (epinglage) : quelqu'un sur le meme Wi-Fi ne peut ni
 * lire les echanges ni se faire passer pour ce poste.
 *
 * Le code d'appairage se termine par deux chiffres de controle, calcules a
 * partir du certificat et de la partie secrete du code. Le poste qui rejoint
 * les verifie AVANT d'envoyer quoi que ce soit : un intermediaire qui
 * presenterait son propre certificat ne connait pas la partie secrete et n'a
 * qu'une chance sur cent de tomber juste.
 */

export type Identity = { cert: string; key: string; fingerprint: string }

const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "tls")

/** Empreinte SHA-256 d'un certificat (hexadecimal, sans separateur). */
export function fingerprintOf(certPem: string): string {
  return new X509Certificate(certPem).fingerprint256.replace(/:/g, "").toLowerCase()
}

/** Deux chiffres de controle liant un certificat a la partie secrete d'un code. */
export function checkDigits(fingerprint: string, secret: string): string {
  const hash = createHash("sha256").update(`jarvis-appairage:${fingerprint}:${secret}`).digest()
  return String(hash.readUInt32BE(0) % 100).padStart(2, "0")
}

/** Certificat DER (tel que le donne une liaison TLS) vers le format PEM. */
export function derToPem(raw: Buffer): string {
  const body = raw.toString("base64").replace(/(.{64})/g, "$1\n").trim()
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`
}

/**
 * Termine une requete HTTPS seulement si le poste d'en face presente bien le
 * certificat retenu a l'appairage. La verification se fait a la fin de la
 * poignee de main, AVANT que l'adresse (qui porte la cle) et le corps ne
 * partent : face a un autre certificat, rien n'est envoye et la requete echoue.
 *
 * La requete doit etre creee avec `rejectUnauthorized: false` et `agent: false` :
 * c'est cette empreinte, et non une chaine d'autorites, qui fait foi.
 */
export function endWhenPinned(req: ClientRequest, pinnedCert: string, body?: string | Buffer): void {
  const expected = fingerprintOf(pinnedCert)
  req.on("socket", (socket) => {
    socket.once("secureConnect", () => {
      try {
        const seen = (socket as TLSSocket).getPeerCertificate().fingerprint256.replace(/:/g, "").toLowerCase()
        if (seen !== expected) {
          req.destroy(new Error("certificat inattendu"))
          return
        }
        req.end(body)
      } catch {
        req.destroy(new Error("certificat illisible"))
      }
    })
  })
}

let cached: Identity | null = null

/** Certificat de ce poste : relu s'il existe, sinon cree (une seule fois). */
export async function identity(): Promise<Identity> {
  if (cached) return cached
  const certFile = join(DIR, "cert.pem")
  const keyFile = join(DIR, "key.pem")
  try {
    const [cert, key] = await Promise.all([readFile(certFile, "utf8"), readFile(keyFile, "utf8")])
    cached = { cert, key, fingerprint: fingerprintOf(cert) }
    return cached
  } catch {
    /* premier usage : creation ci-dessous */
  }
  const { generate } = await import("selfsigned")
  // Valable dix ans : au-dela, il suffira de refaire l'appairage.
  const notAfterDate = new Date(Date.now() + 3650 * 24 * 3600_000)
  const made = await generate([{ name: "commonName", value: "JARVIS" }], { notAfterDate, keyType: "rsa", keySize: 2048, algorithm: "sha256" })
  await mkdir(DIR, { recursive: true })
  await writeFile(certFile, made.cert, "utf8")
  await writeFile(keyFile, made.private, { encoding: "utf8", mode: 0o600 })
  cached = { cert: made.cert, key: made.private, fingerprint: fingerprintOf(made.cert) }
  return cached
}
