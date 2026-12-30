import { OFFERED_CURRENCIES } from '@nexus/factory-domain/money/currency/currencies'
import { dayTyped, FROM_BEFORE_LIMITS, fromBeforeProblems, rowsPasted, type FromBeforeProblem } from '@nexus/factory-domain/payments/from-before/rules'
import { parseAmount } from '../../_shared/model'
import type { Known, OldAsk, OldList, Side } from './api'

/** What was open on the first day: the rows as they are typed or pasted, and what stands in the way of each. Pure. */

export const FIRST_DAY_NAMESPACE = 'finance-first-day'

export interface Typed {
  readonly key: string
  readonly who: string
  readonly number: string
  readonly day: string
  readonly due: string
  readonly amount: string
  /** What the server said of it when it stayed out. */
  readonly said: string | null
}
export type Cell = 'who' | 'number' | 'day' | 'due' | 'amount'
export const CELLS: readonly Cell[] = ['who', 'number', 'day', 'due', 'amount']

export const MOST_ROWS = FROM_BEFORE_LIMITS.rows
let made = 0
export const emptyRow = (): Typed => ({ key: `row-${++made}`, who: '', number: '', day: '', due: '', amount: '', said: null })
export const isEmpty = (row: Typed): boolean => CELLS.every((cell) => row[cell].trim() === '')
/** Always one free line at the end, and three when there is nothing yet. */
export function withRoom(rows: readonly Typed[]): Typed[] {
  const out = [...rows]
  while (out.length < 3 || (out.length < MOST_ROWS && !isEmpty(out[out.length - 1]!))) out.push(emptyRow())
  return out
}

/** Each side has its own address, under the list it belongs to. */
export const FIRST_DAY_PATH: Readonly<Record<Side, string>> = { CUSTOMER: '/finance/payments/first-day', SUPPLIER: '/finance/payables/first-day' }

/** The list it belongs to: the way back. */
export const FIRST_DAY_LIST: Readonly<Record<Side, string>> = { CUSTOMER: '/finance/payments', SUPPLIER: '/finance/payables' }

const plain = (text: string): string => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it')
export const knownAs = (known: readonly Known[], who: string): Known | null => (plain(who) === '' ? null : (known.find((one) => plain(one.name) === plain(who) || (one.called !== null && plain(one.called) === plain(who))) ?? null))
/** The names that fit what is typed: those that begin with it first. */
export function namesLike(known: readonly Known[], who: string, most = 6): Known[] {
  const asked = plain(who)
  if (asked === '' || knownAs(known, who)) return []
  const texts = (one: Known): string[] => [one.name, one.called ?? ''].map(plain)
  const starts = known.filter((one) => texts(one).some((text) => text.startsWith(asked)))
  return [...starts, ...known.filter((one) => !starts.includes(one) && texts(one).some((text) => text.includes(asked)))].slice(0, most)
}

export interface Read {
  /** The first thing that stands in its way, by its cell. */
  readonly problem: { readonly cell: Cell; readonly code: FromBeforeProblem | 'dayNone' } | null
  readonly known: Known | null
  /** Nobody of this name yet: it is added with the same press. */
  readonly isNew: boolean
  /** The sum is not in the company's money, or this customer or supplier is kept in another: it is said before the press. */
  readonly sayCurrency: string | null
  readonly ask: OldAsk | null
}
const CELL_OF: Readonly<Record<FromBeforeProblem, Cell>> = { who: 'who', number: 'number', day: 'day', dayLater: 'day', due: 'due', amount: 'amount' }
/** "2.440": in money three digits after a dot are thousands (a sheet without its cents writes it so); never 2,44. */
const wholeThousands = (text: string): string => (/^\D*\d{1,3}(\.\d{3})+\D*$/.test(text) ? text.replace(/\./g, '') : text)

const SIGN: Readonly<Record<string, string>> = { '€': 'EUR', $: 'USD', '£': 'GBP' }
const inCents = (code: string): boolean => new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits === 2
/** "1.000,00 USD", "$ 1,000.00": the sum without its currency, and the currency that is written; null: none is. One we do not know stays in the text, and is no sum. */
export function currencyTyped(text: string): { readonly text: string; readonly currency: string | null } {
  const word = /(?<![A-Za-z])[A-Za-z]{3}(?![A-Za-z])/.exec(text)?.[0].toUpperCase() ?? null
  if (word !== null && OFFERED_CURRENCIES.includes(word) && inCents(word)) return { text: text.replace(/[A-Za-z]{3}/, '').trim(), currency: word }
  const sign = /[€$£]/.exec(text)?.[0]
  return sign && word === null ? { text: text.replace(sign, '').trim(), currency: SIGN[sign]! } : { text, currency: null }
}

export function readRow(row: Typed, list: Pick<OldList, 'known' | 'currency'>, today: string): Read {
  const known = knownAs(list.known, row.who)
  const day = dayTyped(row.day)
  const due = row.due.trim() === '' ? undefined : dayTyped(row.due)
  const typed = currencyTyped(row.amount)
  const amount = parseAmount(wholeThousands(typed.text))
  const currency = typed.currency ?? list.currency
  const code = fromBeforeProblems({ who: row.who, number: row.number, day, due, amount }, today)[0] ?? null
  return {
    // A day is written, and there is no such day: that is another word than "write the day".
    problem: code === null ? null : { cell: CELL_OF[code], code: code === 'day' && row.day.trim() !== '' ? 'dayNone' : code },
    known,
    isNew: row.who.trim() !== '' && known === null,
    sayCurrency: amount !== null && (currency !== list.currency || (known !== null && known.currency !== currency)) ? currency : null,
    ask: code !== null ? null : { ...(known ? { partyId: known.id } : { name: row.who.trim().slice(0, FROM_BEFORE_LIMITS.name) }), number: row.number.trim(), day: day!, ...(due ? { due } : {}), currency, amount: amount! },
  }
}

/** Lines that come back to be corrected (they were written, and undone), before what is typed now. */
export const backAgain = (rows: readonly Typed[], back: readonly Typed[]): Typed[] => [...back.map((row) => ({ ...row, said: null })), ...rows.filter((row) => !isEmpty(row) && !back.some((one) => one.key === row.key))]

/** Cells of a sheet, put in where the person is: the empty lines first, more lines under them. A single cell is the browser's own to put in. */
export function pasted(rows: readonly Typed[], at: string, text: string): Typed[] | null {
  if (!/[\t\n]/.test(text.replace(/\s+$/, ''))) return null
  const read = rowsPasted(text)
  if (read.length === 0) return null
  const index = Math.max(0, rows.findIndex((row) => row.key === at))
  const news = read.map((cells) => ({ ...emptyRow(), ...cells }))
  return withRoom([...rows.slice(0, index).filter((row) => !isEmpty(row)), ...news, ...rows.slice(index).filter((row) => !isEmpty(row))].slice(0, MOST_ROWS))
}

/** The refusals the page has its own words for (`why.<code>`). */
export const WHY = ['who', 'number', 'day', 'dayNone', 'dayLater', 'due', 'amount', 'NOT_FOUND', 'OTHER_ROLE', 'NEW_NOT_YOU', 'NAME'] as const
export const whyKey = (code: string | null): string => `why.${code !== null && (WHY as readonly string[]).includes(code) ? code : 'OTHER'}`

export function sumsOf(items: readonly { readonly currency: string; readonly openAmount?: number | null | undefined }[]): { currency: string; amount: number }[] {
  const sums = new Map<string, number>()
  for (const item of items) if (typeof item.openAmount === 'number') sums.set(item.currency, (sums.get(item.currency) ?? 0) + item.openAmount)
  return [...sums].map(([currency, amount]) => ({ currency, amount })).filter((sum) => sum.amount !== 0)
}
