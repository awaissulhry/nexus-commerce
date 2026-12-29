/**
 * Messages — what a stranger sent, as plain text. The words of a mail or of a channel are kept and shown as text only, never
 * as HTML: here the HTML of a mail becomes lines, and nothing of it is run, loaded or followed. Pure.
 */

/** The most Nexus keeps of one message. A longer one is cut, and says so. */
export const MAX_MESSAGE_SIGNS = 50_000
export const CUT_WORDS = '[Nexus cut this message here: it is very long. Read the rest on the channel.]'

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', shy: '', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', hellip: '…', bull: '•', middot: '·',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', deg: '°', times: '×', iquest: '¿', iexcl: '¡', szlig: 'ß', ordm: 'º', ordf: 'ª',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', oelig: 'œ', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
}
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec: string, hex: string, name: string) => {
    if (name) {
      const sign = NAMED[name.toLowerCase()]
      if (sign === undefined) return whole
      return /^[A-Z]/.test(name) ? sign.toUpperCase() : sign
    }
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 8 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  })
}

/** Signs nobody sees (and the database refuses): out. Lines are kept, at most one empty line in a row. */
export function tidy(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
    .split('\n').map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
  const clean = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return clean.length <= MAX_MESSAGE_SIGNS ? clean : `${clean.slice(0, MAX_MESSAGE_SIGNS).trimEnd()}\n\n${CUT_WORDS}`
}

/** The visible words of an HTML text, line by line. A link keeps its words, never its address. */
export function htmlToPlain(html: string): string {
  // A very long mail is cut before the work, and no pattern here may start over at every "<": a hostile mail costs no time.
  const source = html.slice(0, 2_000_000)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|head|title|template|noscript|svg|object|iframe)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
  return tidy(decodeEntities(source
    .replace(/\s+/g, ' ')
    .replace(/<br\b[^<>]*>/gi, '\n')
    .replace(/<li\b[^<>]*>/gi, '\n• ')
    .replace(/<\/(?:p|div|h[1-6]|ul|ol|blockquote|table|section|article|header|footer)\s*>/gi, '\n\n')
    .replace(/<\/(?:tr|dt|dd)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<\/?[a-z!][^<>]*>/gi, '')))
}

/** Does this text come as HTML? A single "<b>" a person typed is no HTML mail. */
export const looksLikeHtml = (text: string): boolean => /<\/(?:html|body|table|div|p|span|td)\s*>|<br\s*\/?>|<!doctype html/i.test(text)
