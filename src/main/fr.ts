/**
 * En JavaScript, \b ne connait que les lettres ASCII : « é » n'y est pas un
 * caractere de mot, donc /\bconnect[ée]\b/ echoue sur « connecté » en fin de
 * phrase, et /\b[ée]cran/ sur « écran ». fr() remplace chaque \b par une
 * limite de mot qui comprend toutes les lettres, accents compris.
 */
const WORD = "[\\p{L}\\p{N}_]"
const BOUNDARY = `(?:(?<!${WORD})(?=${WORD})|(?<=${WORD})(?!${WORD}))`

export function fr(pattern: RegExp): RegExp {
  const source = pattern.source.replace(/(^|[^\\])((?:\\\\)*)\\b/g, (_m, before: string, slashes: string) => `${before}${slashes}${BOUNDARY}`)
  return new RegExp(source, pattern.flags.includes("u") ? pattern.flags : `${pattern.flags}u`)
}
