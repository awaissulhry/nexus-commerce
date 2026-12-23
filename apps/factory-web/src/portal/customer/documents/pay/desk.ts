import { isLive, type PayRow } from '../model'

/**
 * "To pay" as one desk, pure: what the customer owes, what it ticked, and where each ticked paper is paid. A bank transfer goes to ONE
 * account in ONE currency, so ticked papers of another account or currency are another transfer.
 */
export interface PayAccount {
  readonly accountHolder: string
  /** None in a country that has no IBAN: then its number. */
  readonly iban: string | null
  readonly accountNumber?: string | null | undefined
  readonly bic: string | null
  readonly bankName: string | null
}

export interface Transfer {
  readonly key: string
  /** null: the factory has no account on record for these papers (it is asked in the chat). */
  readonly bank: PayAccount | null
  readonly currency: string
  readonly amount: number
  /** What to write in the transfer: the papers' own words, one after the other. */
  readonly reference: string
  readonly rows: readonly PayRow[]
}

/** Told and not refused: it waits for the factory's look at its bank, and is owed no more by the customer's own word. */
export const isTold = (row: Pick<PayRow, 'told'>): boolean => row.told !== null && row.told !== undefined
/** A paper the customer may tick: something is open on it, it was not told, and no online payment of it is under way. */
export const isOwed = (row: PayRow): boolean => row.open !== null && row.open > 0 && !isTold(row) && !isLive(row.payment?.status)

/** What is ticked when the page opens: what is late; nothing late, the next one. The customer changes it with a press. */
export function firstTicks(rows: readonly PayRow[]): string[] {
  const owed = rows.filter(isOwed)
  const late = owed.filter((row) => row.daysLate > 0)
  if (late.length > 0) return late.map((row) => row.key)
  const next = [...owed].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  return next ? [next.key] : []
}

const compact = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase()

export function transfersOf(rows: readonly PayRow[], ticked: readonly string[]): Transfer[] {
  const found = new Map<string, PayRow[]>()
  for (const row of rows) {
    if (!ticked.includes(row.key) || !isOwed(row)) continue
    const key = `${row.currency}|${row.bank ? compact(row.bank.iban ?? row.bank.accountNumber ?? '') : ''}`
    found.set(key, [...(found.get(key) ?? []), row])
  }
  return [...found].map(([key, mine]) => ({
    key,
    bank: mine[0]!.bank,
    currency: mine[0]!.currency,
    amount: mine.reduce((sum, row) => sum + (row.open ?? 0), 0),
    reference: [...new Set(mine.map((row) => row.reference).filter((words) => words !== ''))].join(' · '),
    rows: mine,
  }))
}

export interface DeskSums {
  readonly currency: string
  readonly open: number
  readonly late: number
  readonly next: { readonly day: string; readonly amount: number } | null
}

/** The figures on top, one line for each currency: what is owed (told papers left out), what of it is late, the next day and its sum. */
export function sumsOf(rows: readonly PayRow[]): { readonly papers: number; readonly late: number; readonly byCurrency: readonly DeskSums[] } {
  const owed = rows.filter((row) => row.open !== null && row.open > 0 && !isTold(row))
  const currencies = [...new Set(owed.map((row) => row.currency))].sort()
  return {
    papers: owed.length,
    late: owed.filter((row) => row.daysLate > 0).length,
    byCurrency: currencies.map((currency) => {
      const mine = owed.filter((row) => row.currency === currency)
      const ahead = mine.filter((row) => row.daysLate <= 0)
      const day = ahead.filter((row) => row.dueDateKnown).map((row) => row.dueDate.slice(0, 10)).sort()[0] ?? null
      const sum = (list: readonly PayRow[]) => list.reduce((total, row) => total + (row.open ?? 0), 0)
      return { currency, open: sum(mine), late: sum(mine.filter((row) => row.daysLate > 0)), next: day === null ? null : { day, amount: sum(ahead.filter((row) => row.dueDateKnown && row.dueDate.slice(0, 10) === day)) } }
    }),
  }
}

/** An account number as people read it: groups of four. */
export const ibanWords = (iban: string): string => compact(iban).replace(/(.{4})(?=.)/g, '$1 ')
