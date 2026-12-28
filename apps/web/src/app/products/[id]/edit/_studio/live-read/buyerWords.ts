/** A description as a buyer reads it: the words of its HTML, line by line. Pure, so the comparison and the tests need no browser. */
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', bull: '•', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', times: '×', frac12: '½', sup2: '²', szlig: 'ß', ccedil: 'ç', Ccedil: 'Ç', ntilde: 'ñ', Ntilde: 'Ñ', oslash: 'ø', aelig: 'æ', oelig: 'œ' }
const MARKS: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a' }
const decoded = (t: string) => t.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name: string) => {
  if (name[0] === '#') { const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all }
  const accent = /^([A-Za-z])(grave|acute|circ|tilde|uml|ring)$/.exec(name)
  return NAMED[name] ?? (accent ? (accent[1] + MARKS[accent[2]]).normalize('NFC') : all)
})
/** `a < b` is no code; `<p>`, `<br/>` and `</li>` are. */
export const isCode = (value: unknown): boolean => typeof value === 'string' && /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/i.test(value)
export function buyerWords(html: string): string {
  const lines = decoded(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\s+/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n• ').replace(/<br\s*\/?>|<\/?(?:p|div|h[1-6]|ul|ol|li|table|tr|section|article|header|footer|blockquote|hr|details|summary|dl|dt|dd)\b[^>]*>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' ').replace(/<\/?[a-z][^<>]*>/gi, '')).split('\n').map((l) => l.replace(/[\s\u00a0]+/g, ' ').trim())
  return lines.filter((l) => l && l !== '•').join('\n')
}
/** The words alone: two texts that a buyer reads the same are the same, whatever their code. */
export const plainWords = (value: string) => (isCode(value) ? buyerWords(value) : decoded(value)).normalize('NFC').replace(/[•\s\u00a0]+/g, ' ').replace(/ (?=[:;,.!?])/g, '').trim()
/** A whole page and not a text: the theme that Nexus or another tool puts around the description on eBay. */
export const isWholePage = (html: string) => /<(?:!doctype|html|head|body|style|script|input)\b/i.test(html)
