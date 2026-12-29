import type { AmendPreview, Order } from '../api'
import type { Freeze, FreezeStage } from '../depth/api'
import { goodsLines } from './lines-draft'

/**
 * F-OL-01 (d) (Order LINES lane), session 2 PR 4 — what the Lines tab says round its grid, pure: the lines' materials, a company lock on a
 * cell, the charges, and the totals (price readers only: the server's figures, never an estimate). No fetching, no React.
 */

/** owr-s2-16b (prototype rec.js:118 Order facts › Material, leatherWord): each goods line's material once, in the lines' order; null = a
 * line whose material is not decided yet (the read's null). Lines of an older answer (no `material`) are left out. */
export function orderMaterialsOf(order: Pick<Order, 'lines'>): (string | null)[] {
  const out: (string | null)[] = []
  for (const line of goodsLines(order)) {
    if (line.material === undefined) continue
    const name = line.material?.name ?? null
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** A company lock on a cell (or on a line's price): a change goes to the customer to accept, or it never changes. */
export interface CellLock {
  readonly state: 'CHANGE_REQUEST' | 'BLOCKED'
  readonly stage: FreezeStage | null
}

/** A freeze rule's verdict on one size of a line (the company's lock, said on the cell before typing). */
export function cellLockOf(freeze: Freeze | null | undefined, lineId: string, size: string): CellLock | null {
  const cell = freeze?.lines.find((line) => line.lineId === lineId)?.sizes.find((entry) => entry.size === size)
  return cell && cell.locked && cell.state !== 'OPEN' ? { state: cell.state, stage: cell.stage } : null
}

/** A freeze rule's verdict on a line's price. */
export function priceLockOf(freeze: Freeze | null | undefined, lineId: string): CellLock | null {
  const verdict = freeze?.lines.find((line) => line.lineId === lineId)?.fields.find((field) => field.field === 'PRICE')
  return verdict && verdict.state !== 'OPEN' ? { state: verdict.state, stage: verdict.frozenFrom } : null
}

// ---- charges and totals (price readers) ---------------------------------------------------------------------------------------

export interface ChargeRow {
  readonly id: string
  /** DEVELOPMENT / SAMPLE / TOOLING / CHARGE (owr-s2-9w G3: added on the order) when the read says it; null: "Charge". */
  readonly kind: string | null
  readonly forStyle: string | null
  readonly amount: number | null
  /** owr-s2-9w G3: a CHARGE's own words ("Rush fee": the line's description, as the server writes it); null for the quote's kinds. */
  readonly label: string | null
}

export const chargesOf = (order: Pick<Order, 'lines'>): ChargeRow[] =>
  [...order.lines]
    .filter((line) => line.kind === 'FEE')
    .sort((a, b) => a.seq - b.seq)
    .map((line) => ({ id: line.id, kind: line.feeKind ?? null, forStyle: line.style?.code ?? null, amount: line.netAmount ?? null, label: line.feeKind === 'CHARGE' ? (line.description?.trim() || null) : null }))

/** F-OL-09: what the order comes to with what is typed, as the server's preview figured it (minor units): before VAT, and with it. */
export interface ServerFigures {
  readonly net: number | null
  readonly gross: number | null
}

/** null: no figures — the preview refused what is typed, or it carries no prices (Sales never reads money, and the API sends none). */
export function serverFiguresOf(preview: Pick<AmendPreview, 'ok' | 'diff'> | null | undefined): ServerFigures | null {
  const diff = preview?.ok ? preview.diff : null
  return diff?.prices ? { net: diff.netAmountAfter ?? null, gross: diff.grossAmountAfter ?? null } : null
}

/**
 * owr-s2-16 (look round 2 S2-13; prototype rec.js:381-382 linesTab › Totals): the design's facts — the lines' sum, the charges' sum and the
 * total before VAT, a private customer's too (`paid`: what they pay, with it; null: a business, its VAT is on Money). `figures`: of what is typed; null: the order's saved ones. The
 * lines' sum is the total less the charges. null: not known (no price grain, or not read).
 */
export function designTotalsOf(order: Pick<Order, 'lines' | 'priceBasis' | 'netAmount' | 'grossAmount'>, figures: ServerFigures | null = null): { readonly lines: number | null; readonly charges: number | null; readonly total: number | null; readonly paid: number | null } {
  const total = figures?.net ?? order.netAmount ?? null
  const paid = order.priceBasis === 'GROSS' ? (figures?.gross ?? order.grossAmount ?? null) : null
  const amounts = chargesOf(order).map((charge) => charge.amount)
  const charges = amounts.some((amount) => amount === null) ? null : amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
  return { lines: total !== null && charges !== null ? total - charges : null, charges, total, paid }
}
