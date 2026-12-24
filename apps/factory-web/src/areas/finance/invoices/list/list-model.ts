import type { InvoiceRow } from '../../_shared/api'
import type { LiveState } from '../../_shared/hooks'
import type { FinanceAbilities, Phrase } from '../../_shared/model'
import type { ReturnCredit } from '../daily/api'

/** SCR-080 — the list of invoices (InvoicesListView draws it and fetches nothing). */
export interface InvoicesListModel {
  /** The tab Not paid or Paid asks its own payment states, and nobody chose a filter: an empty list is no fault of a filter. */
  tabAlone?: 'unpaid' | 'paid' | null
  /** The goods that can leave, for who may read them: an invoice is made from those that left. */
  goodsHref?: string | null
  /** `/w/<company>`. */
  prefix: string
  can: FinanceAbilities
  /** The company stands outside Italy: no channel of the tax office, no Italian codes. */
  abroad?: boolean
  /** Today in the site's zone (YYYY-MM-DD): overdue words. */
  today: string
  /** N33: what the filter bar shows. */
  filter?: string
  list: { items: InvoiceRow[] | null; more: boolean; problem: string | null }
  /** B-W2a-80: a customer return's credit notes (`?return=<id>`, from the return's inspection): what it would credit now. */
  returnCredit?: { value: ReturnCredit | null; problem: string | null }
  /** When the rows were read (ISO). */
  asOf: string | null
  live: LiveState
  /** Live changes waiting behind "N updates · Show" (rows never move under the cursor). */
  updates: number
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  /** A return's credit notes. */
  dialog: { kind: 'returnCredit'; returnId: string } | null
  dialogProblem: Phrase | null
  busy: boolean
  /** Design cases: the starting selection, the focused row, the keys panel. */
  selected?: string[]
  focusRow?: number
  helpOpen?: boolean
}

export interface InvoicesListActions {
  /** N33: the filter bar's new term. */
  onFilter?: (term: string) => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onExport?: (ids: string[]) => void
  onDialog?: (dialog: InvoicesListModel['dialog']) => void
  onRetryReturnCredit?: () => void
  onCreateReturnCredit?: (lineIds: string[] | null) => void
  onDismissNotice?: () => void
}
