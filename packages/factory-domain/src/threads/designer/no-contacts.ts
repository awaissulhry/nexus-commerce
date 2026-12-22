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
  /(?<=\b(?:tel|telefono|phone|ph|cell|cellulare|mobile|mob|whatsapp|wa|numero|number|call|chiama|chiamami|chiamate)\b\D{0,14})\d[\d\s().-]{5,}\d/giu, // … said to be one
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
