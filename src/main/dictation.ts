/**
 * Dictee continue : transcription Whisper en temps reel vers le notepad.
 *
 * Active le mode dictee : chaque segment transcrit est envoye au renderer
 * pour etre ajoute dans le notepad. Desactive a la commande "stop dictee".
 */

let active = false
let onSegment: ((text: string) => void) | null = null

export function isDictationRequest(text: string): boolean {
  return /\b(?:dict[ée]e|dicte|transcri[st]|[ée]cris\s+(?:ce\s+que|tout\s+ce)|note\s+(?:tout|ce\s+que\s+je\s+dis))\b/i.test(text)
}

export function isStopDictation(text: string): boolean {
  return /\b(?:arr[eê]te|stop|fin|coupe|d[ée]sactive)\s+(?:la\s+)?dict[ée]e\b/i.test(text)
}

export function startDictation(handler: (text: string) => void): string {
  if (active) return "La dictee est deja active, monsieur."
  active = true
  onSegment = handler
  return "Mode dictee active. Je transcris tout ce que vous dites dans le bloc-notes. Dites 'arrete la dictee' pour couper."
}

export function stopDictation(): string {
  if (!active) return "La dictee n'est pas active."
  active = false
  onSegment = null
  return "Dictee terminee."
}

export function isDictating(): boolean {
  return active
}

export function feedSegment(text: string): void {
  if (!active || !onSegment) return
  onSegment(text)
}
