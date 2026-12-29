/**
 * Money that reaches the server as text: a cell of a file, a number of a saved rule. "1.200" is 1200 to one person and 1.2 to another,
 * and `Number()` made a price of 1.20 of it without a word. It is asked, never guessed, in the words the web says under a field
 * (`apps/web/src/lib/typed-money.ts` reads what a person types; this is the same rule for the roads that pass no field).
 */
const MONEY_KEY = /(^|_)(price|value_with_tax)(_|$)|Price$|^bestOffer(Floor|Ceiling)$/
/** Is this column money? The web decides by the same keys (`moneyFields.ts`): a weight or a length is the decimal it looks like. */
export const isMoneyKey = (key: string | undefined): boolean => !!key && MONEY_KEY.test(key)

const bare = (value: unknown) => String(value ?? '').replace(/[€$£\s\u00a0\u202f]|EUR|USD|GBP/gi, '')

/** The question for a text that reads two ways; null for a number, and for a text that reads one way. */
export function moneyReadsTwoWays(value: unknown): string | null {
  const text = bare(value)
  if (typeof value !== 'string' || !/^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return null
  const comma = (n: number) => String(n).replace('.', ',')
  const whole = text.replace(/[.,]/, ''), decimal = Number(text.replace(',', '.'))
  return `${value.trim()} can be ${whole} or ${comma(decimal)}. Type ${whole} or ${comma(Math.round(decimal * 100) / 100)}.`
}

/** "12,50", "€ 1.234,56" and "1,234.56" as a number; NaN for no amount, and for one that reads two ways. */
export function moneyOfText(value: unknown): number {
  if (typeof value === 'number') return value
  const text = bare(value)
  if (moneyReadsTwoWays(value)) return Number.NaN
  if (/^[+-]?\d+([.,]\d+)?$/.test(text)) return Number(text.replace(',', '.'))
  const grouped = /^([+-]?\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:(?!\2)[.,](\d+))?$/.exec(text)
  return grouped ? Number(`${grouped[1].split(grouped[2]).join('')}.${grouped[3] ?? '0'}`) : Number.NaN
}
