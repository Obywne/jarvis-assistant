import { readdir, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

type GoogleToken = { refresh_token: string; client_id: string; client_secret: string; token_uri?: string }

/** Jeton OAuth laisse par le serveur Gmail/Agenda (dossier .google_workspace_mcp). */
export async function googleToken(): Promise<GoogleToken | null> {
  const dir = join(homedir(), ".google_workspace_mcp", "credentials")
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith(".json"))
    for (const file of files) {
      const parsed = JSON.parse((await readFile(join(dir, file), "utf8")).replace(/^﻿/, ""))
      if (parsed?.refresh_token && parsed?.client_id && parsed?.client_secret) return parsed as GoogleToken
    }
  } catch {
    /* pas de compte Google relie */
  }
  return null
}

let cached: { token: string; until: number } | null = null

/** Jeton d'acces Google valide, renouvele au besoin (il dure une heure). */
export async function googleAccess(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.token
  const token = await googleToken()
  if (!token) throw new Error("compte Google non relie")
  const res = await fetch(token.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: token.client_id,
      client_secret: token.client_secret,
      refresh_token: token.refresh_token,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`Google a refuse le jeton (${res.status})`)
  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) throw new Error("jeton Google absent")
  cached = { token: data.access_token, until: Date.now() + Math.max(60, (data.expires_in ?? 3600) - 300) * 1000 }
  return data.access_token
}

/** Appel en lecture a l'API Gmail du compte relie. */
export async function gmail<T>(path: string): Promise<T> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me" + path, {
    headers: { authorization: `Bearer ${await googleAccess()}` },
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`Gmail ${res.status}`)
  return (await res.json()) as T
}

export type MailHead = { id: string; threadId: string; at: number; from: string; subject: string; snippet: string }

/** En-tetes et apercu des messages correspondant a une recherche Gmail. */
export async function searchMail(query: string, max = 25): Promise<MailHead[]> {
  const list = await gmail<{ messages?: { id: string }[] }>(`/messages?maxResults=${max}&q=${encodeURIComponent(query)}`)
  const ids = list.messages ?? []
  const heads: (MailHead | null)[] = []
  // Par lots de 10 : Gmail limite le debit par seconde.
  for (let start = 0; start < ids.length; start += 10) {
    heads.push(...(await Promise.all(ids.slice(start, start + 10).map(async ({ id }) => {
      try {
        const m = await gmail<{
          id: string
          threadId: string
          internalDate?: string
          snippet?: string
          payload?: { headers?: { name: string; value: string }[] }
        }>(`/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)
        const header = (name: string) => m.payload?.headers?.find((h) => h.name === name)?.value ?? ""
        return {
          id: m.id,
          threadId: m.threadId,
          at: Number(m.internalDate ?? 0),
          from: header("From").replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim(),
          subject: header("Subject").trim(),
          snippet: (m.snippet ?? "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
        }
      } catch {
        return null
      }
    }))))
  }
  return heads.filter((h): h is MailHead => Boolean(h)).sort((a, b) => b.at - a.at)
}
