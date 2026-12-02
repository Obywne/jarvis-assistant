/**
 * Panneau holographique générique.
 *
 * C'est la surface d'affichage que l'agent remplit lui-même : au lieu de se
 * contenter de parler, JARVIS projette le contenu (un mail, une météo, une
 * liste de fichiers, un diagnostic) dans une fenêtre à son style, puis en
 * énonce l'essentiel à voix haute.
 *
 * Un seul format, donc toute nouvelle capacité devient visuelle sans écrire
 * une ligne d'interface.
 */
export type PanelBlock =
  /** Paragraphe de texte. */
  | { type: "text"; text: string; dim?: boolean }
  /** Titre de section. */
  | { type: "heading"; text: string }
  /** Couples clé/valeur, façon relevé technique (expéditeur, date, objet…). */
  | { type: "fields"; items: { key: string; value: string }[] }
  /** Liste à puces lumineuses. */
  | { type: "list"; items: string[]; ordered?: boolean }
  /** Tableau compact. */
  | { type: "table"; head: string[]; rows: string[][] }
  /** Jauge 0–100 avec étiquette (batterie, disque, charge…). */
  | { type: "meter"; label: string; value: number; unit?: string }
  /** Bloc préformaté : code, sortie de commande, extrait brut. */
  | { type: "code"; text: string }
  /** Citation mise en valeur (extrait de message, réponse courte). */
  | { type: "quote"; text: string; author?: string }
  /** Séparateur. */
  | { type: "divider" }
  /** Vignettes d'état : plusieurs indicateurs côte à côte. */
  | { type: "stats"; items: { label: string; value: string; accent?: boolean }[] }

export type PanelData = {
  title: string
  subtitle?: string
  blocks: PanelBlock[]
}

/** Valide un panneau reçu de l'agent, en tolérant les écarts de forme. */
export function parsePanel(raw: unknown): PanelData | null {
  if (!raw || typeof raw !== "object") return null
  const input = raw as Record<string, unknown>
  const title = typeof input.title === "string" ? input.title.trim() : ""
  if (!title) return null

  const blocks = Array.isArray(input.blocks) ? input.blocks.filter(isBlock) : []
  return {
    title: title.slice(0, 120),
    subtitle: typeof input.subtitle === "string" ? input.subtitle.slice(0, 200) : undefined,
    blocks: blocks.slice(0, 60)
  }
}

function isBlock(value: unknown): value is PanelBlock {
  if (!value || typeof value !== "object") return false
  const block = value as Record<string, unknown>
  switch (block.type) {
    case "text":
    case "heading":
    case "code":
    case "quote":
      return typeof block.text === "string"
    case "fields":
      return Array.isArray(block.items)
    case "list":
      return Array.isArray(block.items)
    case "table":
      return Array.isArray(block.head) && Array.isArray(block.rows)
    case "meter":
      return typeof block.label === "string" && typeof block.value === "number"
    case "stats":
      return Array.isArray(block.items)
    case "divider":
      return true
    default:
      return false
  }
}
