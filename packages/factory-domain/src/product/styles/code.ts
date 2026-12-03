/**
 * A product's code from its name (owb-pd-wf1, walk O11: "A new product" has no Code field) — ONE rule for the office's "A new product"
 * (apps/factory-web styles/list) and the portal's "A new design" (owr-s4-f8, apps/factory-api product/portal-designs): the name's letters
 * and digits joined by "-", at most 24; taken already, the next try ("-2" … "-9").
 */

/** A product's code made from its name while the person has not typed one: letters and digits, words joined by "-", at most 24. */
export function codeFromName(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
  let code = ''
  for (const word of words) {
    const next = code ? `${code}-${word}` : word
    if (next.length > 24) break
    code = next
  }
  return code || (words[0] ?? '').slice(0, 24)
}

/** A product code the server takes: 1 to 24 capital letters or digits, with . _ - inside. */
export const isStyleCode = (code: string): boolean => /^[A-Z0-9](?:[A-Z0-9._-]{0,22}[A-Z0-9])?$/.test(code)
/** How many codes "Make the draft" tries when one made from the name is taken already (the name's code, then -2 … -9). */
export const CODE_TRIES = 9
/** The code of try `n` (1 = the name's code; then the name's code cut to room for "-n"), never past 24 characters. */
export function codeTry(base: string, n: number): string {
  if (n <= 1) return base
  const tail = `-${n}`
  return `${base.slice(0, 24 - tail.length).replace(/[-._]+$/, '')}${tail}`
}
