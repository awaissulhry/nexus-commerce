/**
 * WHAT WAS OPEN ON THE FIRST DAY. A factory that starts with this app has invoices of its old program that are still to be paid: customers owe them, or
 * we owe them to suppliers. They were made, booked and counted for the VAT before, so here only one thing of each counts: who, its number, its day, and
 * what is still open. With it the bank's lines find what they pay, and the pages of money tell the truth from the first day.
 *
 * Never here: VAT, goods, a journal, a paper. Pure.
 */

export const FROM_BEFORE_SIDES = ['CUSTOMER', 'SUPPLIER'] as const
/** Who owes: a customer us, or we a supplier. */
export type FromBeforeSide = (typeof FROM_BEFORE_SIDES)[number]

/** Kept on a customer's one as the rule that decided about a deposit's invoice: none comes of it. */
export const FROM_BEFORE_RULE = 'FROM_BEFORE'

export const FROM_BEFORE_LIMITS = Object.freeze({ rows: 200, number: 40, name: 200, bytes: 256 * 1024 })

/** What stands wrong in a row, by the field it stands in. */
export type FromBeforeProblem = 'who' | 'number' | 'day' | 'dayLater' | 'due' | 'amount'
export interface FromBeforeRow {
  readonly who: string | null
  readonly number: string
  /** Its day, yyyy-mm-dd; null: not one. */
  readonly day: string | null
  /** When it is to be paid; undefined: not said, null: said and no day. */
  readonly due?: string | null | undefined
  /** What is still open, minor units; null: not an amount above 0. */
  readonly amount: number | null
}
export function fromBeforeProblems(row: FromBeforeRow, today: string): FromBeforeProblem[] {
  const problems: FromBeforeProblem[] = []
  if (row.who === null || row.who.trim() === '') problems.push('who')
  if (row.number.trim() === '') problems.push('number')
  if (row.day === null) problems.push('day')
  else if (row.day > today) problems.push('dayLater')
  if (row.due === null || (row.due !== undefined && row.day !== null && row.due < row.day)) problems.push('due')
  if (row.amount === null || row.amount <= 0) problems.push('amount')
  return problems
}

const pad = (value: number): string => String(value).padStart(2, '0')
const MONTH_OF: Readonly<Record<string, number>> = { gen: 1, jan: 1, feb: 2, mar: 3, apr: 4, mag: 5, may: 5, giu: 6, jun: 6, lug: 7, jul: 7, ago: 8, aug: 8, set: 9, sep: 9, ott: 10, oct: 10, nov: 11, dic: 12, dec: 12 }
/**
 * A day as people and sheets write it: 3/12/2026, 03.12.26, 2026-12-03, or the number a sheet keeps for it (46359); null: no day. Italy's order: the
 * day first.
 */
export function dayTyped(text: string): string | null {
  const typed = text.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, '')
  const made = (year: number, month: number, day: number): string | null => {
    const full = year < 100 ? 2000 + year : year
    const date = new Date(Date.UTC(full, month - 1, day))
    return full >= 2000 && full < 2100 && date.getUTCFullYear() === full && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${full}-${pad(month)}-${pad(day)}` : null
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(typed)
  if (iso) return made(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const usual = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2}|\d{4})$/.exec(typed)
  if (usual) return made(Number(usual[3]), Number(usual[2]), Number(usual[1]))
  // "7-nov-26", as a sheet likes to show it, and "31122026".
  const named = /^(\d{1,2})[/.\- ]*([a-z]{3})[a-z]*\.?[/.\- ]*(\d{2}|\d{4})$/i.exec(typed)
  if (named) return made(Number(named[3]), MONTH_OF[named[2]!.toLowerCase()] ?? 0, Number(named[1]))
  const solid = /^(\d{2})(\d{2})(\d{4})$/.exec(typed)
  if (solid) return made(Number(solid[3]), Number(solid[2]), Number(solid[1]))
  if (/^\d{5}$/.test(typed)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Number(typed) * 86_400_000)
    return made(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
  }
  return null
}

export interface PastedRow {
  readonly who: string
  readonly number: string
  readonly day: string
  readonly due: string
  readonly amount: string
}
type Column = keyof PastedRow
const COLUMNS: readonly Column[] = ['who', 'number', 'day', 'due', 'amount']
/** What a sheet's first line calls them. */
const HEADS: Readonly<Record<Column, RegExp>> = {
  who: /^(chi|cliente|fornitore|nome|ragione sociale|who|customer|supplier|name)$/i,
  number: /^(n\.?|nr\.?|num\.?|numero|numero fattura|fattura|n\. fattura|number|invoice|invoice number)$/i,
  day: /^(del|data|data fattura|data documento|day|date|invoice date)$/i,
  due: /^(scadenza|scade|scade il|data scadenza|due|due date)$/i,
  amount: /^(importo|aperto|ancora aperto|residuo|saldo|da pagare|da incassare|totale|amount|open|still open|balance|total)$/i,
}

/**
 * Cells copied from a sheet, as rows: by the names of the first line when it has some of ours, else in the order of the page (who, number, day, due,
 * open). Without a due day the last of four cells is the amount. Empty lines are left out.
 */
export function rowsPasted(text: string): PastedRow[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.split('\t').map((cell) => cell.trim().replace(/^"(.*)"$/s, '$1').replace(/""/g, '"'))).filter((cells) => cells.some((cell) => cell !== ''))
  if (lines.length === 0) return []
  const named = lines[0]!.map((cell) => COLUMNS.find((column) => HEADS[column].test(cell)) ?? null)
  const known = named.filter((column) => column !== null)
  const heads = known.length >= 2 && new Set(known).size === known.length
  const rows = heads ? lines.slice(1) : lines
  return rows.map((cells) => {
    const at = (column: Column): string => {
      if (heads) return cells[named.indexOf(column)] ?? ''
      if (cells.length === 4) return column === 'due' ? '' : (cells[column === 'amount' ? 3 : COLUMNS.indexOf(column)] ?? '')
      return cells[COLUMNS.indexOf(column)] ?? ''
    }
    return { who: at('who'), number: at('number'), day: at('day'), due: at('due'), amount: at('amount') }
  })
}
