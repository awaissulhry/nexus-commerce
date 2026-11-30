/**
 * owr-s2-2 P4 (R5 P4; prototype core.js:499-500 remakeOfDraft: '"Remake of order 13" in the subject (or a pick by hand) links the old
 * order. The products, sizes and the mockup come from it.'): the customer's own order number a draft's subject names as a remake, in
 * the portal's two languages — "Remake of order 13", "remake of your order #13", "Rifacimento dell'ordine 13", "rifacimento ordine 13".
 * Pure: the web reads it while the subject is typed and asks the server to copy that order (POST …/remake); the server finds the
 * customer's OWN order by that number (never another customer's, never the office's series).
 */

const PATTERNS: readonly RegExp[] = [
  /\bremake\s+of\s+(?:your\s+)?order\s*(?:no\.?\s*|n\.?\s*)?#?\s*(\d{1,9})\b/i,
  /\brifacimento\s+(?:dell['’]\s*|del\s+|di\s+)?(?:vostro\s+|tuo\s+)?ordine\s*(?:n\.?\s*)?#?\s*(\d{1,9})\b/i,
]

/** The order number a subject names as a remake ("Remake of order 13" → 13); null: none. */
export function remakeNumberOf(subject: string | null | undefined): number | null {
  const text = (subject ?? '').trim()
  if (text === '') return null
  for (const pattern of PATTERNS) {
    const match = pattern.exec(text)
    if (match) {
      const number = Number(match[1])
      if (Number.isInteger(number) && number >= 1) return number
    }
  }
  return null
}
