import type { BankLine } from '../api'
import type { Phrase } from '../model'

/** An open invoice of a supplier, as the window lists it. */
export interface OpenInvoice {
  readonly id: string
  readonly supplier: { readonly id: string; readonly name: string }
  readonly number: string
  readonly issueDate: string
  readonly dueDate: string | null
  /** What is transferred for it now: less its credit notes with a yes. Not for who sees no costs. */
  readonly asks?: number | undefined
  readonly currency: string
  /** Somebody said yes to it: it is paid with the line. */
  readonly yes: boolean
}

export interface PaidInvoicesModel {
  readonly line: BankLine
  readonly rows: readonly OpenInvoice[] | null
  readonly problem: string | null
  readonly q: string
  readonly ticked: readonly string[]
  /** "These all the same": the sums differ. */
  readonly allTheSame: boolean
  readonly busy: boolean
  readonly problems: readonly Phrase[] | null
  readonly lockAsked: boolean
  readonly lockReason: string
}

const fold = (value: string): string => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** The ticked ones first, then what the search finds, in the line's currency; once one is ticked only its supplier's: a line pays one supplier. */
export function shownInvoices(model: Pick<PaidInvoicesModel, 'rows' | 'q' | 'ticked' | 'line'>): OpenInvoice[] {
  const rows = (model.rows ?? []).filter((row) => row.currency === model.line.currency)
  const supplier = rows.find((row) => model.ticked.includes(row.id))?.supplier.id
  const own = supplier ? rows.filter((row) => row.supplier.id === supplier) : rows
  const words = fold(model.q).split(/\s+/).filter((word) => word.length > 1)
  const found = supplier || words.length === 0 ? own : own.filter((row) => words.some((word) => fold(`${row.supplier.name} ${row.number}`).includes(word)))
  // A name the bank writes its own way finds nothing: all are shown then.
  return found.length > 0 ? found : own
}

export const sumOf = (rows: readonly Pick<OpenInvoice, 'asks'>[]): number => rows.reduce((sum, row) => sum + (row.asks ?? 0), 0)

/** What the bank paid beside what the ticked ones ask: the same, more, or less. */
export const besideSum = (line: Pick<BankLine, 'amount'>, sum: number): 'FITS' | 'MORE' | 'LESS' => {
  const paid = Math.abs(line.amount ?? 0)
  return paid === sum ? 'FITS' : paid > sum ? 'MORE' : 'LESS'
}
