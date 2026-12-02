/** Découpe un flux de texte en phrases prononçables, au fil de l'eau. */
const BOUNDARIES = ".!?…"

export class SentenceSplitter {
  private buffer = ""

  push(chunk: string): string[] {
    this.buffer += chunk
    const out: string[] = []

    for (;;) {
      const cut = this.boundary()
      if (cut < 0) break
      const sentence = this.buffer.slice(0, cut).trim()
      this.buffer = this.buffer.slice(cut).replace(/^\s+/, "")
      if (sentence) out.push(sentence)
    }

    return out
  }

  flush(): string {
    const rest = this.buffer.trim()
    this.buffer = ""
    return rest
  }

  private boundary(): number {
    for (let i = 0; i < this.buffer.length; i += 1) {
      const char = this.buffer[i]
      if (char === "\n") return i + 1
      if (BOUNDARIES.includes(char) && i + 1 < this.buffer.length) {
        if (/\s/.test(this.buffer[i + 1])) return i + 1
      }
    }
    return -1
  }
}
