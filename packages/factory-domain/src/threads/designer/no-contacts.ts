/**
 * What a customer typed with its order, as a factory designer reads it who has no contact with it: the brief whole, and no way to a person in it —
 * a phone number, an e-mail, a link and an account name become dots. A size, a date, a price list code and a quantity stay (they are the work).
 * It is a net, not a wall: words that spell a number out pass. The rule who reads what is ./contact. Pure.
 */
export const HIDDEN_CONTACT = '•••'

const WAYS: readonly RegExp[] = [
  /[^\s@<>()"',;]{1,64}@(?!\d+x\.)[^\s@<>()"',;]{1,255}\.[^\s@<>()"',;.]{2,}/giu, // an e-mail, as long as one can be ("logo@2x.png" is the size of a picture)
  /\b(?:https?:\/\/|www\.)[^\s<>"']+/giu, // a link
  /\b(?:wa\.me|t\.me|instagram\.com|facebook\.com|fb\.me|m\.me|linktr\.ee|bit\.ly|linkedin\.com|tiktok\.com|wechat\.com)\b[^\s<>"']*/giu, // … typed without its beginning
  /(?<![\w@])@(?!\d+(?:mm|cm|m|dpi|ppi|px|x|k|pcs|pz)?\b)[a-z0-9_][\w.]{2,}/giu, // an account name ("@300dpi" is none)
]

/** Digits with at most a little between them: one number to call, or a list of sizes, a day, a number of the work. */
const RUN = /(?<![\p{L}\p{N}_/-])(?:\+ ?)?\(?\d+(?:[ \u00a0./()-]{1,3}\d+)*(?![\p{L}\p{N}_])/gu
/** The words just before it say that it is a number to call. ("Number" alone says nothing; a call-off is an order.) */
const TO_CALL = /\b(?:tel|telefono|phone|ph|cell|cellulare|mobile|mob|whatsapp|wa|call(?!\s?-?off\b)|chiama|chiamami|chiamate)\b\D{0,14}$/iu
/** A length or a weight comes right after it: a measure. */
const MEASURE = /^\s?(?:(?:mm|cm|gr|kg)\b|[mg](?![\w.]))/iu

/** No number to call has more groups than this: a text of nothing but digits is read in one go, however long it is. */
const MOST_GROUPS = 9

interface Group {
  readonly digits: string
  readonly from: number
  readonly to: number
}

/** 48 50 52 54, or 460 420 380: three or more, each as long as the other, always up or always down, are a list. */
function isList(groups: readonly Group[]): boolean {
  if (groups.length < 3 || groups.some((group) => group.digits.length !== groups[0]!.digits.length)) return false
  const steps = groups.slice(1).map((group, index) => Number(group.digits) - Number(groups[index]!.digits))
  return steps.every((step) => step > 0) || steps.every((step) => step < 0)
}

/**
 * Whether these groups are ONE number to call, by how many digits it has: an Italian mobile has ten, a landline with its area nine to eleven, one with
 * its country (its 00 counted) or a word that says so eight to sixteen. Anything longer or shorter is the work: a part's number, a bar code, sizes.
 * Written in groups it begins as one is dialled: with 3xx, with an area, with 00 and a country. "01234/2026" and "0573982 500 pz" do not.
 */
function isNumberToCall(groups: readonly Group[], said: { readonly plus: boolean; readonly toCall: boolean }): boolean {
  const digits = groups.map((group) => group.digits).join('')
  const count = digits.length
  if (isList(groups) && !(said.plus && count >= 10)) return false
  const first = groups[0]!.digits
  if (said.plus) return count >= 9 && count <= (digits.startsWith('393') ? 12 : 13)
  if (digits.startsWith('00')) return groups.length === 1 ? /^0039[03]\d{8,10}$/.test(digits) : (/^00(?:[1-9]\d{0,2})?$/.test(first) && count >= 11 && count <= 16) || (/^0039(?:3\d{2}|0\d{1,3})$/.test(first) && count >= 13 && count <= 15)
  if (said.toCall && count >= 8 && count <= 12) return true
  if (digits.startsWith('3')) return groups.length === 1 ? count === 10 || (count === 12 && digits.startsWith('393')) : count === 10 && first.length === 3
  if (count < 9 || count > 11 || !/^0[1-9]/.test(first)) return false
  if (groups.length === 1) return true
  return groups.length === 2 ? first.length <= 4 || (first.length === 5 && count === 11) : /^(?:02|06|0\d{2,3})$/.test(first)
}

/** Where a day stands among the groups (12/12/2026, 2026-12-28): no number to call goes over it. */
const inADay = (text: string, groups: readonly Group[]): ReadonlySet<number> =>
  new Set(
    groups.flatMap((group, at) => {
      const [second, third] = [groups[at + 1], groups[at + 2]]
      if (!second || !third) return []
      const day = text.slice(group.from, third.to)
      return /^(?:(?:0?[1-9]|[12]\d|3[01])([./-])(?:0?[1-9]|1[0-2])\1(?:19|20)\d{2}|(?:19|20)\d{2}([./-])(?:0?[1-9]|1[0-2])\2(?:0?[1-9]|[12]\d|3[01]))$/.test(day) ? [at, at + 1, at + 2] : []
    }),
  )

/** The numbers to call in a text, as dots. `standing`: one unbroken run of digits is a number of theirs (their order's, their own column's) and stays. */
function withoutNumbers(text: string, standing: boolean): string {
  return text.replace(RUN, (run: string, at: number) => {
    const groups = [...run.matchAll(/\d+/g)].map((found): Group => ({ digits: found[0], from: found.index, to: found.index + found[0].length }))
    const days = inADay(run, groups)
    const toCall = TO_CALL.test(text.slice(Math.max(0, at - 32), at))
    let read = ''
    let done = 0
    for (let start = 0; start < groups.length; start += 1) {
      // It begins where the run begins, or after a space: never in the middle of a price or a measure.
      if (days.has(start) || (start > 0 && !/[ \u00a0(]/.test(run.slice(groups[start - 1]!.to, groups[start]!.from)))) continue
      const said = { plus: start === 0 && run.startsWith('+'), toCall: start === 0 && toCall }
      const near = groups.slice(start, start + MOST_GROUPS)
      const day = near.findIndex((_, index) => days.has(start + index))
      const open = day < 0 ? near : near.slice(0, day)
      const endsBy = (by: typeof said): number[] => open.flatMap((_, index) => (isNumberToCall(open.slice(0, index + 1), by) ? [start + index] : []))
      // By itself the shortest reading: what follows it is a quantity. Only its country, or a word before it, says it is one: the longest.
      const [byItself, all] = [said.plus || groups[start]!.digits.startsWith('00') ? [] : endsBy({ plus: false, toCall: false }), endsBy(said)]
      if (all.length === 0) continue
      let end = byItself[0] ?? all[all.length - 1]!
      if (!said.plus && isList(near)) continue
      if (standing && start === end && !said.plus && !said.toCall) continue
      const measured = MEASURE.test(text.slice(at + groups[end]!.to))
      if (measured && end > start && !said.plus && !said.toCall) continue
      // An extension written on to it goes with it.
      while (end + 1 < groups.length && !/[ \u00a0]/.test(run.slice(groups[end]!.to, groups[end + 1]!.from))) end += 1
      read += run.slice(done, start === 0 ? 0 : groups[start]!.from) + HIDDEN_CONTACT
      done = groups[end]!.to
      start = end
    }
    return done === 0 ? run : read + run.slice(done)
  })
}

export const withoutContacts = (text: string, standing = false): string => withoutNumbers(WAYS.reduce((now, way) => now.replace(way, HIDDEN_CONTACT), text), standing)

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

/** Where the customer keeps its own numbers: its number of the order, its own columns. One unbroken run of digits stays there. */
const THEIR_NUMBERS = /^(?:customerRef|ownColumns|ownValues|own)$/

/** A finished answer (a draft, a line, a row of the log) read so whole: a field that is added to it later is read so too. */
export function answerWithoutContacts<T>(value: T, key = '', standing = false): T {
  if (typeof value === 'string') return (NOT_TYPED.test(key) || (NAMED.test(key) && !/[\s@]/.test(value)) ? value : withoutContacts(value, standing)) as T
  if (Array.isArray(value)) return value.map((one: unknown) => answerWithoutContacts(one, key, standing)) as T
  return isPlain(value) ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, answerWithoutContacts(one, name, standing || THEIR_NUMBERS.test(name))])) as T) : value
}

/** The endings the factory's files have. ("marta@brand.com" ends with none of them.) */
const ENDINGS = new Set('jpg jpeg png gif webp heic heif bmp tif tiff svg pdf ai eps ps psd psb cdr indd idml afdesign sketch fig dxf dwg plt hpgl stl obj step stp igs 3dm dst emb exp pes jef vp3 vip xxx hus pec dsb dsz tap mrk zprj doc docx odt rtf txt md xls xlsx xlsm ods csv tsv ppt pptx odp key zip rar 7z eml msg xml json html htm ttf otf woff woff2 webm ogg opus mp3 m4a wav aac amr mp4 mov avi mkv 3gp'.split(' '))
/** Endings that a mail address can have too. */
const ALSO_A_DOMAIN = /^(?:ai|ps|md|zip|mov)$/i
const IS_A_MAIL = /^[^\s@]+@(?!\d+x$)[^\s@]+$/i

/** A file's name read so: the part before its ending. The ending always stays, it says what the file is. */
export function fileNameWithoutContacts(name: string): string {
  const [, body, ending] = /^(.+)\.([a-z0-9]{1,8})$/i.exec(name) ?? []
  if (body === undefined || ending === undefined || !ENDINGS.has(ending.toLowerCase())) return withoutContacts(name)
  return `${ALSO_A_DOMAIN.test(ending) && IS_A_MAIL.test(body) ? HIDDEN_CONTACT : withoutContacts(body)}.${ending}`
}
