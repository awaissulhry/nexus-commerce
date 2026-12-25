/**
 * The only lines of script in the papers that we print from HTML (many packing slips, the customs paper). The browser runs them only
 * because the answer names their fingerprint, and that is made from these words (api-content-security-policy.ts): change a line here
 * and it goes on working; write a script anywhere else in a paper and it stays dead.
 */

/** Behind a button: `onclick="${PRINT_AT_PRESS}"`. */
export const PRINT_AT_PRESS = 'window.print()'
/** A page that opens its print window by itself: `<script>${PRINT_AT_OPEN}</script>`, not a sign more between the tags. */
export const PRINT_AT_OPEN = "if (window.location.hash !== '#noprint') window.addEventListener('load', () => setTimeout(() => window.print(), 250))"

const signs: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const paperWords = (words: string): string => words.replace(/[&<>"']/g, (sign) => signs[sign])
/** The page in the place of a paper that cannot be opened. */
export const noPaper = (title: string, words: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${paperWords(title)}</title></head><body style="font-family:sans-serif;padding:24px;max-width:60ch"><h1>${paperWords(title)}</h1><p>${paperWords(words)}</p></body></html>`
