/**
 * What a customer typed with its order, as a factory designer reads it who has no contact with it: the brief whole, and no way to a person in it —
 * a phone number, an e-mail, a link and an account name become dots. A size, a date, a price list code and a quantity stay (they are the work).
 * It is a net, not a wall: words that spell a number out pass. The rule who reads what is ./contact. Pure.
 */
export const HIDDEN_CONTACT = '•••'

const WAYS: readonly RegExp[] = [
  /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[^\s@<>()"',;.]{2,}/giu, // an e-mail
  /\b(?:https?:\/\/|www\.)[^\s<>"']+/giu, // a link
  /\b(?:wa\.me|t\.me|instagram\.com|facebook\.com|fb\.me|m\.me|linktr\.ee|bit\.ly|linkedin\.com|tiktok\.com|wechat\.com)\b[^\s<>"']*/giu, // … typed without its beginning
  /(?<![\w@])@[a-z0-9_][\w.]{2,}/giu, // an account name
  /(?<![\w+])(?:\+|00)\s?\d[\d\s().-]{6,}\d/gu, // a number with its country
  /(?<=\b(?:tel|telefono|phone|ph|cell|cellulare|mobile|mob|whatsapp|wa|numero|number|call|chiama|chiamami|chiamate)\b\D{0,14})(?!\d{4}-\d{2}-\d{2}(?!\d))\d[\d\s().-]{5,}\d/giu, // … said to be one (a day is none: "WhatsApp Image 2026-12-23")
  /(?<![\w./-])0\d{1,3}[\s./-]?\d{5,8}(?![\w/-])/gu, // a landline
  /(?<![\w./-])3\d{2}[\s.-]?\d{3}[\s.-]?\d{3,4}(?![\w/-])/gu, // an Italian mobile
]

export const withoutContacts = (text: string): string => WAYS.reduce((now, way) => now.replace(way, HIDDEN_CONTACT), text)

/** A row (a line, an order) with these typed fields read so; any other field, and one that holds no text, as it is. */
export function wordsWithoutContacts<T extends object>(row: T, fields: readonly string[]): T {
  const out: Record<string, unknown> = { ...(row as Record<string, unknown>) }
  for (const field of fields) if (typeof out[field] === 'string') out[field] = withoutContacts(out[field])
  return out as T
}

/** What nobody typed: an id, a time, the address of a page or a picture, the app's own words for a state. */
const NOT_TYPED = /^(?:id|ids|at|url|href|key|face|side|kind|type|status|state|currency|language|contentType|recordType|productType|sha256)$|(?:Id|Ids|At|Url|Href|Key)$/
/** A code or a number of one word is a product's, an order's: it can look like a number to call. */
const NAMED = /^(?:code|number|seq)$/
const isPlain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value) as never)

/** A finished answer (a draft, a line, a row of the log) read so whole: a field that is added to it later is read so too. */
export function answerWithoutContacts<T>(value: T, key = ''): T {
  if (typeof value === 'string') return (NOT_TYPED.test(key) || (NAMED.test(key) && !/[\s@]/.test(value)) ? value : withoutContacts(value)) as T
  if (Array.isArray(value)) return value.map((one: unknown) => answerWithoutContacts(one, key)) as T
  return isPlain(value) ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, answerWithoutContacts(one, name)])) as T) : value
}

/** A file's name read so. Its ending stays: it says what the file is. */
export function fileNameWithoutContacts(name: string): string {
  const read = withoutContacts(name)
  const ending = /\.[a-z0-9]{2,8}$/i.exec(name)?.[0] ?? ''
  if (read === name || read.endsWith(ending)) return read
  const body = name.slice(0, name.length - ending.length)
  return withoutContacts(body) === body ? read : `${read}${ending}`
}
