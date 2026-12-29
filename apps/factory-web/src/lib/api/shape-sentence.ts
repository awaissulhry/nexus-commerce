/**
 * A refusal of the SHAPE of what was sent comes as the checker writes it ("Invalid string: must match pattern /^\d{1,6}…/", "Too big: expected
 * string to have <=200 characters"): words for a programmer. No page shows one. `plainShape` says the same in small words, in both languages, as
 * the answer is read (./errors.ts), so every place that shows a refusal's sentence shows this one; a page that knows its field says more itself.
 */
export interface PlainWords {
  readonly en: string
  readonly it: string
}

const RAW = /^(?:Invalid (?:string|input|option|type|format|value|number|date|ISO|UUID|email|URL|element|key|discriminator)\b|Too (?:big|small): |Unrecognized keys?\b|Expected (?:a decimal string|an integer amount|an ISO|a calendar day)\b|(?:String|Number|Array) must )/
export const isShapeSentence = (message: string): boolean => RAW.test(message)

const grouped = (number: number | string, separator: ',' | '.'): string => String(number).replace(/\B(?=(\d{3})+(?!\d))/g, separator)
/** "999,999": the most that fits in so many digits. */
const most = (digits: number, separator: ',' | '.'): string => grouped('9'.repeat(digits), separator)

/** A number of so many digits, with so many decimals at most. */
const numberWords = (digits: number, decimals: number): PlainWords =>
  decimals === 0
    ? { en: `A whole number, ${most(digits, ',')} at most.`, it: `Un numero intero, al massimo ${most(digits, '.')}.` }
    : { en: `A number like 480 or 58.50: ${most(digits, ',')} at most, with ${decimals} decimals or fewer.`, it: `Un numero come 480 o 58,50: al massimo ${most(digits, '.')}, con ${decimals} decimali o meno.` }

const OTHER: PlainWords = { en: 'This is not written the way this field takes it.', it: 'Questo campo non lo prende scritto così.' }
const TOO_BIG: PlainWords = { en: 'This is too big.', it: 'Questo è troppo grande.' }
/** The biggest number a column holds: a limit of the machine, no number a person knows. */
const MACHINE_LIMIT = 2_000_000_000

/** An amount travels in cents: its limit is said without a number, or it would read a hundred times too big. */
function amountBound(side: 'big' | 'small', sign: string, value: number): PlainWords {
  if (side === 'big') return { en: 'This amount is too big.', it: 'Questo importo è troppo grande.' }
  if (sign === '>=' && value === 0) return { en: 'An amount cannot be below 0.', it: 'Un importo non può essere sotto 0.' }
  if (value <= 1) return { en: 'Type an amount above 0.', it: 'Scrivi un importo sopra 0.' }
  return { en: 'This amount is too small.', it: 'Questo importo è troppo piccolo.' }
}

/** Whether the field at this place holds an amount in cents, by its name (`body/lines/0/netAmount`, `transportPrice`, `unitCost`). */
export const holdsAmount = (path: string): boolean => /(?:amount|price|cost|charge|fee|freeFrom)$/i.test(path)

/** The checker's sentence in small words; null: the sentence is no checker's, and is shown as it is. `amount`: the field holds an amount in cents. */
export function plainShape(message: string, amount = false): PlainWords | null {
  if (!isShapeSentence(message)) return null
  // These two carry names of the program (a choice "email", a key "currency"): none of them says what was typed.
  if (/^(?:Invalid (?:option|discriminator)|Unrecognized key)/.test(message)) return OTHER
  const pattern = /must match pattern \/\^\\d(?:\{\d+,(\d+)\})?(?:\((?:\?:)?\\\.\\d(?:\{\d+,(\d+)\})?\)\?)?\$\//.exec(message)
  if (pattern?.[1]) return numberWords(Number(pattern[1]), pattern[2] ? Number(pattern[2]) : 0)
  const digits = /at most (\d+) digits before and (\d+) after the dot/.exec(message)
  if (digits) return numberWords(Number(digits[1]), Number(digits[2]))
  const bound = /^Too (big|small): expected (string|number|int|array|set|file)\b.*?(<=|<|>=|>)\s?(-?[\d.]+)/.exec(message)
  if (bound) {
    const [, side, kind, sign, value] = bound as unknown as [string, 'big' | 'small', string, string, string]
    const [en, it] = [grouped(value.split('.')[0]!, ',') + (value.includes('.') ? `.${value.split('.')[1]}` : ''), grouped(value.split('.')[0]!, '.') + (value.includes('.') ? `,${value.split('.')[1]}` : '')]
    if (kind === 'string') {
      if (side === 'small' && Number(value) <= 1) return { en: 'This is still empty.', it: 'Questo è ancora vuoto.' }
      return side === 'big' ? { en: `At most ${en} letters.`, it: `Al massimo ${it} lettere.` } : { en: `At least ${en} letters.`, it: `Almeno ${it} lettere.` }
    }
    if (kind === 'array' || kind === 'set') {
      if (side === 'small' && Number(value) <= 1) return { en: 'Choose at least one.', it: 'Scegline almeno uno.' }
      return side === 'big' ? { en: `At most ${en} at a time.`, it: `Al massimo ${it} alla volta.` } : { en: `At least ${en}.`, it: `Almeno ${it}.` }
    }
    if (amount) return amountBound(side, sign, Number(value))
    if (side === 'big' && Number(value) >= MACHINE_LIMIT) return TOO_BIG
    if (sign === '>') return { en: `More than ${en}.`, it: `Più di ${it}.` }
    if (sign === '<') return { en: `Less than ${en}.`, it: `Meno di ${it}.` }
    return side === 'big' ? { en: `${en} at most.`, it: `Al massimo ${it}.` } : { en: `${en} or more.`, it: `${it} o più.` }
  }
  if (/received undefined|received null/.test(message)) return { en: 'This is still missing.', it: 'Questo manca ancora.' }
  if (/integer amount/.test(message)) return { en: 'An amount like 480 or 58.50.', it: 'Un importo come 480 o 58,50.' }
  if (/calendar day|ISO date\b/.test(message)) return { en: 'This is not a day we can read.', it: 'Questo non è un giorno che leggiamo.' }
  if (/ISO 8601|ISO (?:date)?time\b/.test(message)) return { en: 'This is not a time we can read.', it: 'Questa non è un’ora che leggiamo.' }
  if (/^Expected an ISO\b.*\bcurrency/.test(message)) return { en: 'This is not a currency, like EUR or USD.', it: 'Questa non è una valuta, come EUR o USD.' }
  if (/^Expected an ISO\b.*\bcountr/.test(message)) return { en: 'This is not a country, like IT or DE.', it: 'Questo non è un paese, come IT o DE.' }
  if (/^Expected an ISO\b.*\blanguage/.test(message)) return { en: 'This is not a language, like it or de.', it: 'Questa non è una lingua, come it o de.' }
  if (/^Expected an ISO weekday/.test(message)) return { en: 'A day of the week: 1 is Monday, 7 is Sunday.', it: 'Un giorno della settimana: 1 è lunedì, 7 è domenica.' }
  if (/^Invalid email\b/.test(message)) return { en: 'This is not a mail address.', it: 'Questo non è un indirizzo mail.' }
  return OTHER
}

/** The language of the page: each door's shell writes it on the document. */
export const pageLanguage = (): keyof PlainWords => (typeof document !== 'undefined' && document.documentElement?.lang?.startsWith('it') ? 'it' : 'en')
