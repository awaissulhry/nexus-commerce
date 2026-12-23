import { payAskHref, payHeld, type PayFacts, type PayRow } from '../model'
import { sumsOf, transfersOf } from './desk'
import type { PayDeskModel } from './view/PayDesk'

/** The desk's view model from what was read and ticked: one builder for the live page and its design cases. */
export function payDeskModelOf(input: {
  readonly state: PayDeskModel['state']
  readonly rows: readonly PayRow[]
  readonly ticked: readonly string[]
  readonly today: string
  readonly prefix: string
  readonly facts: PayFacts
  /** Why nothing goes now (a preview, no connection), in words. */
  readonly held: string | null
  /** The role may not tell the factory about payments: in words; null: it may. */
  readonly mayNot: string | null
  readonly telling?: boolean
  readonly takingBack?: string | null
  readonly busy?: string | null
}): PayDeskModel {
  const { rows, ticked, facts } = input
  const sums = sumsOf(rows)
  const transfers = transfersOf(rows, ticked)
  // A card pays one paper at a time.
  const [row, ...others] = transfers.flatMap((transfer) => transfer.rows)
  return {
    state: input.state,
    rows,
    ticked,
    papers: sums.papers,
    late: sums.late,
    sums: sums.byCurrency,
    transfers,
    today: input.today,
    tellHeld: input.held ?? input.mayNot,
    telling: input.telling ?? false,
    card: row && others.length === 0 && payHeld(row, facts) === null ? row : null,
    fileHeld: input.held,
    busy: input.busy ?? null,
    takingBack: input.takingBack ?? null,
    askHref: (one) => payAskHref(input.prefix, one),
  }
}
