import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

/** Courriers photographies depuis l'iPhone, conserves sur ce PC uniquement. */
const DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Jarvis", "courrier")

export async function saveLetter(jpeg: Buffer): Promise<string> {
  await mkdir(DIR, { recursive: true })
  const path = join(DIR, `courrier-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`)
  await writeFile(path, jpeg)
  return path
}

export function letterPrompt(path: string, cli: string): string {
  const today = new Date().toLocaleDateString("sv-SE")
  return [
    `[[jarvis:courrier]] Monsieur vient de photographier un courrier papier : ${path}`,
    "Lis cette image avec ton outil de lecture de fichier.",
    `Projette ensuite un panneau titre « COURRIER » : en « fields » l'expediteur, l'objet, la date du courrier, les montants a payer ; en « list » les points importants ; en « list » les echeances (date limite de paiement, rendez-vous, delai de reponse).`,
    `Pour chaque echeance future (nous sommes le ${today}), pose un rappel la veille a 9 h : & "${cli}" alarm "AAAA-MM-JJT09:00" "sujet court". Si tes outils Google Agenda sont disponibles, cree aussi l'evenement a la date de l'echeance.`,
    "A voix haute : qui ecrit, ce qu'on attend de monsieur, et pour quand. Trois phrases maximum. Si l'image est illisible, dis-le simplement."
  ].join(" ")
}
