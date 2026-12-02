/**
 * Reglages du telephone demandes a la voix : « coupe le Wi-Fi », « mets le mode
 * avion », « luminosite a 60 % », « desactive Voice Access ». Ils sont reconnus
 * ici, sans le cerveau, pour partir tout de suite par la ligne de commande du
 * telephone (phone-shell.ts). Au moindre doute, rien n'est reconnu et la phrase
 * suit son chemin habituel.
 *
 * Aucune dependance : la reconnaissance se verifie seule (scripts/phone-shell-check).
 */
export type PhoneSetting =
  | { kind: "toggle"; name: string; on: boolean }
  | { kind: "brightness"; percent: number }
  | { kind: "service"; label: string; on: boolean }

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim()

const LEAD = ["jarvis", "s'il te plait", "stp", "est ce que tu peux", "est ce que tu pourrais", "peux tu", "tu peux", "pourrais tu", "vas y", "alors", "ok", "euh"]
const TAIL = ["s'il te plait", "stp", "merci", "maintenant", "tout de suite", "jarvis"]

function clean(raw: string): string {
  let t = norm(raw)
  for (let changed = true; changed; ) {
    changed = false
    for (const lead of LEAD) {
      if (t.startsWith(lead + " ")) {
        t = t.slice(lead.length + 1)
        changed = true
      }
    }
    for (const tail of TAIL) {
      if (t.endsWith(" " + tail)) {
        t = t.slice(0, -tail.length - 1)
        changed = true
      }
    }
  }
  return t
}

const ON = "(?:active|activer|actives|activez|allume|allumer|rallume|mets|met|mais|mettre|remets|remet|enclenche|lance|rebranche)"
const OFF = "(?:desactive|desactiver|desactives|desactivez|coupe|couper|eteins|eteint|eteindre|et teint|arrete|arreter|enleve|enlever|retire|retirer|stoppe|ferme|debranche)"
const ART = "(?:le |la |l'|les |mon |ma |mes |du |de la )?"
const PHONE = "(?: (?:du|de mon|sur mon|sur le|de ce|sur ce) (?:telephone|tel|portable|fold|samsung))?"

const TARGETS: [string, string][] = [
  ["wifi", "(?:wi ?fi)"],
  ["bluetooth", "(?:bluetooth|blue tooth)"],
  ["donnees", "(?:donnees(?: mobiles| cellulaires)?|data|4g|5g|internet mobile|reseau mobile)"],
  ["avion", "mode avion"],
  ["sombre", "(?:mode sombre|theme sombre|mode nuit)"],
  ["economie", "(?:economie d'energie|economiseur de batterie|economie de batterie|mode economie(?: d'energie)?)"],
  ["localisation", "(?:localisation|geolocalisation|gps|position)"],
  ["nfc", "nfc"],
  ["rotation", "(?:rotation(?: auto(?:matique)?)?(?: de l'ecran)?)"]
]

/** Services d'accessibilite connus par leur nom dit a voix haute (et ce que l'oreille en fait : « web access »). */
const SERVICES: [string, string][] = [
  ["Voice Access", "(?:(?:voice|vois|voix|web) ?acc?ess?|acces vocal)"],
  ["TalkBack", "(?:talk ?back|lecteur d'ecran)"]
]

const UNITS: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16
}
const TENS: Record<string, number> = { vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 }

/** Nombre de 0 a 100, en chiffres ou en lettres (« soixante dix », « quatre vingt », « vingt cinq »). */
function numberOf(text: string): number | null {
  if (/^\d{1,3}$/.test(text)) return Number(text)
  const w = text.split(" ")
  const small = (p: string[]): number | null =>
    p.length === 1 ? UNITS[p[0]] ?? null : p.length === 2 && p[0] === "dix" && ["sept", "huit", "neuf"].includes(p[1]) ? 10 + UNITS[p[1]] : null
  if (text === "cent") return 100
  if (w[0] === "quatre" && /^vingts?$/.test(w[1] ?? "")) {
    if (w.length === 2) return 80
    const more = small(w.slice(2))
    return more !== null && more >= 1 && more <= 19 ? 80 + more : null
  }
  const tens = TENS[w[0]]
  if (tens !== undefined) {
    const rest = w.slice(1).filter((x, i) => !(i === 0 && x === "et"))
    if (!rest.length) return w.length === 1 ? tens : null
    const more = small(rest)
    return more !== null && more >= 1 && more <= (tens === 60 ? 19 : 9) ? tens + more : null
  }
  return small(w)
}

/** Le reglage demande, ou null si la phrase n'en est pas un (ou pas clairement). */
export function phoneSetting(raw: string): PhoneSetting | null {
  const t = clean(raw)
  if (!t || t.split(" ").length > 12) return null

  for (const [name, target] of TARGETS) {
    if (new RegExp(`^${ON} ${ART}${target}${PHONE}$`).test(t)) return { kind: "toggle", name, on: true }
    if (new RegExp(`^${OFF} ${ART}${target}${PHONE}$`).test(t)) return { kind: "toggle", name, on: false }
  }
  // « passe en mode avion », « mets le telephone en mode sombre », « sors du mode avion »
  const mode = /^(?:passe|passer|mets|met|mais|bascule)(?: le telephone| le tel| mon telephone)? en (mode avion|mode sombre|mode nuit|mode clair)$/.exec(t)
  if (mode) return mode[1] === "mode avion" ? { kind: "toggle", name: "avion", on: true } : { kind: "toggle", name: "sombre", on: mode[1] !== "mode clair" }
  if (/^(?:sors|sortir|quitte|quitter) (?:du|le) mode avion$/.test(t)) return { kind: "toggle", name: "avion", on: false }

  for (const [label, target] of SERVICES) {
    if (new RegExp(`^${ON} ${ART}(?:service )?${target}${PHONE}$`).test(t)) return { kind: "service", label, on: true }
    if (new RegExp(`^${OFF} ${ART}(?:service )?${target}${PHONE}$`).test(t)) return { kind: "service", label, on: false }
  }

  const light = new RegExp(`^(?:(?:mets|met|mais|regle|passe|monte|baisse) )?(?:la )?luminosite(?: de l'ecran)?${PHONE} (?:a|au|sur) (.+?)(?: pour ?cent)?$`).exec(t)
  if (light) {
    const value = light[1].trim()
    const percent = /^(?:fond|maximum|max|bloc)$/.test(value) ? 100 : /^(?:minimum|min)$/.test(value) ? 5 : /^(?:la )?moitie$/.test(value) ? 50 : numberOf(value)
    if (percent !== null && percent >= 0 && percent <= 100) return { kind: "brightness", percent }
  }
  return null
}
