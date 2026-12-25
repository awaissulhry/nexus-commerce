/**
 * Messages — what a person typed in a chat, without the person. Everything that leaves for an AI goes through here: the
 * text of "Copy chat for AI" AND every prompt of Nexus itself. In place of the person stands [name], [phone], [address],
 * [e-mail] or [number] (a tax, identity or bank number: buyers write it when they want an invoice); an answer that still holds one of these cannot be sent (GAP, message-check.ts).
 *
 * It takes out:
 *   - the names of this buyer (the order's, the chat's) in any spelling of capitals and accents, a name after "my name is"
 *     and a name under "Kind regards", in Italian, German, French, Spanish and English;
 *   - this order's address lines, town and postal code, and anything SHAPED like a street with a number or a postal code
 *     with its town;
 *   - every e-mail address, and every number shaped like a phone (nine digits or more).
 * It keeps order numbers, dates, prices, sizes and centimetres: without them no answer can be written.
 *
 * It cannot know everything (another person's name in the middle of a sentence). So the page always shows the exact text
 * and says "Read the text before you paste it". Pure.
 */

export const GAPS = ['[name]', '[phone]', '[address]', '[e-mail]', '[number]'] as const
export const GAP = /\[(name|phone|address|e-mail|number)\]/i

const LINK = /(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi
/** Starts only at the first sign of a word: else one word of 100,000 signs without an "@" (a hostile mail) takes seconds. */
const MAIL = /(?<![^\s@<>()[\],;:"'])[^\s@<>()[\],;:"']+@[^\s@<>()[\],;:"']+\.[^\s@<>()[\],;:"'.]{2,}/g
/** Order numbers of Amazon and eBay look like phones: they stay. */
const ORDER_NUMBER = /(?<![\d-])(?:\d{3}-\d{7}-\d{7}|\d{2}-\d{5}-\d{5}|#\d{3,12})(?![\d-])/g
/** 24.12.2026, 24/12/2026, 2026-12-24: a date with a full year stays. */
const DATE = /(?<![\d./-])(?:\d{1,2}[./-]\d{1,2}[./-]20\d{2}|20\d{2}-\d{2}-\d{2})(?![./-]?\d)/g
const PHONE = /(?:\+|\b00)?\(?\d[\d ()/.\-\u00a0]{6,}\d/g

/** Tax, identity and bank numbers of a person or a small firm, with the country's own shape. */
const IDENTITY: RegExp[] = [
  // Italian codice fiscale (a digit may be written as a letter when two people would get the same code).
  /(?<![\p{L}\d])[A-Z]{3}\s?[A-Z]{3}\s?[\dLMNP-V]{2}[A-EHLMPRST][\dLMNP-V]{2}\s?[A-Z][\dLMNP-V]{3}[A-Z](?![\p{L}\d])/giu,
  // IBAN, with or without spaces.
  /(?<![\p{L}\d])[A-Z]{2}\d{2}(?:\s?(?=[A-Z\d]{0,3}\d)[A-Z\d]{4}){3,7}(?:\s?[A-Z\d]{1,3})?(?![\p{L}\d])/gu,
  // Spanish DNI, NIE and CIF.
  /(?<![\p{L}\d])(?:\d{8}[ -]?[A-HJ-NP-TV-Z]|[XYZ][ -]?\d{7}[ -]?[A-HJ-NP-TV-Z]|[ABCDEFGHJNPQRSUVW][ -]?\d{7}[\dA-J])(?![\p{L}\d])/gu,
  // A VAT number with its country in front.
  /(?<![\p{L}\d])(?:ATU|AT|BE|CZ|DE|DK|EL|ES|FI|FR|GB|HR|HU|IE|IT|LU|NL|PL|PT|RO|SE|SI|SK)\s?[A-Z\d]{0,2}\d{7,12}(?:B\d{2})?(?![\p{L}\d])/gu,
]

const digitsOf = (text: string) => text.replace(/\D/g, '').length

/** "38 40 42 44 46": sizes, not a phone. Two-digit numbers that only go up, and no leading 0 or +. */
function isSizeList(text: string): boolean {
  if (/^\+|^0/.test(text)) return false
  const parts = text.split(/[ /\u00a0-]+/)
  return parts.length >= 3 && parts.every((part) => /^\d{2,3}$/.test(part)) && parts.every((part, i) => i === 0 || Number(part) > Number(parts[i - 1]))
}
const isPhone = (text: string) => digitsOf(text) >= 9 && !isSizeList(text.trim())

/** "our-shop.example.it", without http or www: an address too. Not "bene.It" (a missing space) and not a mail address. */
const ENDINGS = 'it|com|de|fr|es|eu|net|org|shop|store|online|info|uk|ch|nl|pl|pt|ie'
const BARE_LINK = new RegExp(`(?<![\\p{L}\\d@._/-])(?=[A-Za-z\\d-]{0,62}[A-Za-z])(?:[A-Za-z\\d][A-Za-z\\d-]{0,62}\\.){1,4}(?:${ENDINGS}|${ENDINGS.toUpperCase()})(?![\\p{L}\\d@-])(?:/[^\\s<>"')\\]]*)?`, 'gu')

export const linksOf = (text: string): string[] => [...(text.match(LINK) ?? []), ...(text.replace(LINK, ' ').match(BARE_LINK) ?? [])]
export const hasLink = (text: string): boolean => linksOf(text).length > 0
export const hasMail = (text: string): boolean => (text.match(MAIL) ?? []).length > 0

/** Two dates with a hyphen between them ("24.12.2026-28.12.2026") are dates too. */
const ANY_DATE = /(?<!\d)(?:\d{1,2}[./-]\d{1,2}[./-]20\d{2}|20\d{2}-\d{2}-\d{2})(?!\d)/g
/** A mobile with its country in front and without the "+" (Italy, Spain, France, Great Britain, Germany). */
const MOBILE = /^(?:393\d{8,9}|34[67]\d{8}|33[67]\d{8}|447\d{9}|491[567]\d{8,9})$/
/**
 * Does a number in a text that goes OUT look like a phone? Written in groups, with "+" or "00", or up to ten digits long.
 * One long number (a parcel, an EAN, an invoice, an item on eBay) is none: the buyer needs it.
 */
function looksLikePhone(found: string): boolean {
  const text = found.trim()
  const digits = text.replace(/\D/g, '')
  if (digits.length < 9 || digits.length > 15 || isSizeList(text)) return false
  // "2026-000123": an invoice with its year.
  if (/^20\d{2}[/-]\d+$/.test(text)) return false
  return !/^\d+$/.test(text) || text.startsWith('00') || digits.length <= 10 || MOBILE.test(digits)
}
/** `keep` = the order's own numbers (order, parcel, item): they pass, also written in groups. */
export function hasPhone(text: string, keep: readonly (string | null | undefined)[] = []): boolean {
  let rest = text.replace(LINK, ' ').replace(ORDER_NUMBER, ' ').replace(ANY_DATE, ' ')
  for (const number of keep) {
    const signs = [...(number ?? '').replace(/[^\p{L}\d]/gu, '')]
    if (signs.length > 4) rest = rest.replace(new RegExp(`(?<![\\p{L}\\d])${signs.join('[ .-]?')}(?![\\p{L}\\d])`, 'giu'), ' x ')
  }
  return (rest.match(PHONE) ?? []).some(looksLikePhone)
}

const ACCENTS: Record<string, string> = {
  a: 'aàáâãäåāă', c: 'cçćč', d: 'dđď', e: 'eèéêëēėę', g: 'gğ', i: 'iìíîïīı', l: 'lł', n: 'nñńň', o: 'oòóôõöøō', r: 'rř', s: 'sśşšș', t: 'tťț', u: 'uùúûüūů', y: 'yýÿ', z: 'zźżž',
}
const BASE = new Map(Object.entries(ACCENTS).flatMap(([base, all]) => [...all].map((ch) => [ch, base] as const)))
/** A pattern that finds a word in any spelling of capitals and accents ("jose" finds "José"). */
const loose = (word: string) => [...word].map((ch) => {
  const base = BASE.get(ch.toLowerCase())
  return base ? `[${ACCENTS[base]}]` : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}).join('')
const wordPattern = (words: string) => words.trim().split(/[\s,.;-]+/).filter(Boolean).map(loose).join('[\\s,.;-]*')

export interface PersonInText {
  names?: readonly (string | null | undefined)[]
  /** Address lines, town, postal code. A country or a two-letter province is left alone. */
  address?: readonly (string | null | undefined)[]
  /** Numbers that must stay although they look like a phone: this order's number, the item number. */
  keep?: readonly (string | null | undefined)[]
}

/** "Marco F." gives "Marco F." and "Marco"; a shop's stand-in name ("Amazon customer") gives nothing. */
export function namesOf(name: string | null | undefined): string[] {
  const full = (name ?? '').trim().replace(/\s+/g, ' ')
  if (!full || /^(amazon customer|ebay buyer|buyer|customer|guest|unknown|cliente|kunde|client)$/i.test(full)) return []
  return [...new Set([full, ...full.split(/[\s_]+/).filter((part) => part.length > 2 && !part.endsWith('.') && !/^\d+$/.test(part))])]
}

/** The parts of an order's shipping address that name a place or a person, in every spelling the channels store. */
export function personOfAddress(address: unknown): { names: string[]; address: string[] } {
  const a = (address && typeof address === 'object' ? address : {}) as Record<string, unknown>
  const pick = (...keys: string[]) => keys.map((key) => a[key]).filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
  return {
    names: [...pick('name', 'Name', 'fullName', 'recipientName', 'company', 'Company', 'companyName'), pick('first_name', 'last_name').join(' ')].flatMap(namesOf),
    address: pick(
      'line1', 'addressLine1', 'AddressLine1', 'address1', 'street', 'line2', 'addressLine2', 'AddressLine2', 'address2', 'street2', 'AddressLine3', 'addressLine3',
      'city', 'City', 'cityName', 'postalCode', 'PostalCode', 'postal_code', 'zip', 'county', 'County', 'phone', 'Phone', 'telephone',
    ),
  }
}

/** A list of words in any capitals, for patterns that must still see the capital of a NAME. */
const anyCase = (list: string) => [...list].map((ch) => (/\p{L}/u.test(ch) ? `[${ch.toLowerCase()}${ch.toUpperCase().length === 1 ? ch.toUpperCase() : ch}]` : ch)).join('')
const NAME_PART = "\\p{Lu}(?:\\.|[\\p{L}'’-]+)"
const NAME = `${NAME_PART}(?:\\s+(?:(?:de|di|da|del|della|dos|van|von|der|la|le)\\s+)?${NAME_PART}){0,2}`
const INTRODUCED = new RegExp(`((?:^|[^\\p{L}])(?:${['mi chiamo', 'il mio nome è', 'my name is', 'mein name ist', 'ich heiße', 'ich heisse', 'je m’appelle', "je m'appelle", 'mon nom est', 'me llamo', 'mi nombre es'].map(anyCase).join('|')})\\s*:?\\s+)(?:${NAME}|\\p{L}{3,})`, 'gu')
/** A name alone under "Kind regards" at the end of a message. */
const CLOSING = ['grazie', 'grazie mille', 'cordiali saluti', 'distinti saluti', 'un saluto', 'saluti', 'grüße', 'grüßen', 'gruß', 'grüsse', 'grüssen', 'danke', 'merci', 'cordialement', 'bien à vous', 'saludos', 'gracias', 'un saludo', 'regards', 'thanks', 'thank you', 'cheers'].map(anyCase).join('|')
const SIGNED = new RegExp(`((?:^|[^\\p{L}])(?:${CLOSING})[^\\S\\n]*[,.!]*\\s*(?:\\n\\s*|-\\s*|–\\s*|,\\s*))(?:${NAME}|(?<=\\n\\s*)(?!(?:ciao|grazie|saluti|thanks|merci|danke|gracias|hola)\\b)\\p{Ll}{3,})(\\s*[.!]?\\s*)$`, 'u')

const LOWER_WORDS = "[\\p{L}'’.-]+"
/** Words after "via" that are not a street ("via mail entro 2 giorni"). */
const NOT_A_STREET = '(?!(?:e-?mail|mail|posta|web|chat|whatsapp|telefono|messaggio|amazon|ebay|internet|app|sms)\\b)'
const HOUSE = '(?:n\\.?|nr\\.?|n°|no\\.?)?\\s*\\d{1,4}\\s?[a-zA-Z]?(?![\\p{L}\\d])'
const STREETS = [
  // Italian and Spanish: the kind first, the number last.
  new RegExp(`(?<![\\p{L}\\d])(?:via|viale|v\\.le|piazza|p\\.za|piazzale|corso|vicolo|largo|strada|contrada|località|calle|c/|avenida|avda\\.?|plaza|paseo|carretera|travesía)\\s*${NOT_A_STREET}(?:${LOWER_WORDS}\\s+){0,4}${LOWER_WORDS}\\s*,?\\s*${HOUSE}`, 'giu'),
  // German: "Hauptstr. 5", "Am Alten Weg 12".
  new RegExp(`(?<![\\p{L}\\d])(?:(?:Am|Im|An|Auf|Zum|Zur|der|dem|den|\\p{Lu}\\p{L}+)[ -]){0,3}\\p{L}*(?:[sS]traße|[sS]trasse|[sS]tr\\.|[wW]eg|[pP]latz|[aA]llee|[gG]asse|[rR]ing|[uU]fer|[dD]amm)\\s+${HOUSE}`, 'gu'),
  // French and English: the number first.
  new RegExp(`(?<![\\p{L}\\d])\\d{1,4}\\s?(?:bis|ter|[a-z])?\\s*,?\\s*(?:rue|avenue|av\\.|boulevard|bd\\.?|allée|chemin|impasse|place|route|quai|cours|square)\\s+(?:${LOWER_WORDS}\\s+){0,4}\\p{L}[\\p{L}'’-]*`, 'giu'),
  new RegExp(`(?<![\\p{L}\\d])\\d{1,4}\\s?[a-z]?\\s+(?:\\p{L}[\\p{L}'’-]*\\s+){1,3}(?:street|road|lane|avenue|drive|close|crescent|court|gardens|terrace)(?![\\p{L}])`, 'giu'),
  // A postal code with its town ("36100 Vicenza", "SW1A 1AA").
  /(?<![\d.,€$£-])\d{5}\s+\p{Lu}[\p{L}'’-]{2,}(?:\s+\p{Lu}[\p{L}'’-]+){0,2}/gu,
  /(?<![\p{L}\d])[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}(?![\p{L}\d])/gu,
]

/** A text without the person. See the file's head for what goes and what stays. */
export function withoutPerson(text: string, person: PersonInText = {}): string {
  const kept: string[] = []
  const hold = (value: string) => `\u0001${kept.push(value) - 1}\u0001`
  let out = text
  for (const number of [...new Set((person.keep ?? []).map((n) => (n ?? '').trim()).filter((n) => n.length > 2))].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${number.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\d])`, 'gu'), hold)
  }
  out = out.replace(ORDER_NUMBER, hold).replace(MAIL, '[e-mail]').replace(DATE, hold)
  for (const number of IDENTITY) out = out.replace(number, '[number]')
  const swap = (words: readonly (string | null | undefined)[], mark: string) => {
    const usable = [...new Set(words.map((w) => (w ?? '').trim()).filter((w) => w.length > 2))].sort((a, b) => b.length - a.length)
    for (const word of usable) out = out.replace(new RegExp(`(?<![\\p{L}\\d])${wordPattern(word)}(?![\\p{L}\\d])`, 'giu'), mark)
  }
  // The whole street line first, then the same line without its house number, then the shapes.
  const address = (person.address ?? []).filter((line): line is string => !!line)
  swap([...address, ...address.map((line) => line.replace(/[\s,]*\d+\s?[a-z]?\s*$/i, '')).filter((line) => line.trim().split(/\s+/).length > 1)], '[address]')
  for (const street of STREETS) out = out.replace(street, '[address]')
  out = out.replace(PHONE, (match) => (isPhone(match) ? '[phone]' : match))
  swap((person.names ?? []).flatMap((name) => (name ? [name] : [])), '[name]')
  out = out.replace(INTRODUCED, (_match, before: string) => `${before}[name]`).replace(SIGNED, (_match, before: string, after: string) => `${before}[name]${after}`)
  out = out.replace(/\[address\](?:[\s,]*\[address\])+/g, '[address]').replace(/\[name\](?:\s+\[name\])+/g, '[name]')
  return out.replace(/\u0001(\d+)\u0001/g, (_match, i: string) => kept[Number(i)])
}

export interface Masked {
  text: string
  /** Puts back what was taken out, in a text a model made of the masked one. A gap that is not sure stays a gap. */
  restore(answer: string): string
}
/**
 * A text without the person that can get them back at home: a model translates "Dear [name]", and the shop reads "Dear
 * Marta". Only when it is certain: each gap is found again in the original, and a kind that stood for two different things
 * ("[name] … [name]") stays, because a translation may turn the order around.
 */
export function maskPerson(text: string, person: PersonInText = {}): Masked {
  const masked = withoutPerson(text, person)
  const pieces = masked.split(/(\[(?:name|phone|address|e-mail|number)\])/)
  const was = new Map<string, Set<string>>()
  let at = pieces[0].length
  let sure = text.startsWith(pieces[0])
  for (let i = 1; sure && i < pieces.length; i += 2) {
    const [gap, next] = [pieces[i], pieces[i + 1]]
    const last = i + 2 >= pieces.length
    const end = last ? text.length - next.length : next ? text.indexOf(next, at + 1) : -1
    const piece = text.slice(at, end)
    sure = end > at && text.startsWith(next, end) && withoutPerson(piece, person) === gap
    was.set(gap, (was.get(gap) ?? new Set()).add(piece))
    at = end + next.length
  }
  return {
    text: masked,
    restore: (answer) => !sure ? answer : [...was].reduce((out, [gap, values]) => (values.size === 1 ? out.split(gap).join([...values][0]) : out), answer),
  }
}
