import { ownHeadOf } from '@nexus/factory-domain/sales/orders/line-words'
import { CELL_OF_CODE, cellOfIssue } from '../../../../lib/lines-grid/draft/model'
import type { AskRowInput, LineAskRules } from '../../../../lib/lines-grid/order/asks'
import { isOrderLine, type OrderAskIn, type OrderLineIn, type Words } from '../../../../lib/lines-grid/order/model'
import type { OrderGridPrices } from '../../../../lib/lines-grid/order/OrderLinesGrid'
import { askInOf, productTypeOf, typedDescriptionOf, type KnownProduct } from '../../../../lib/lines-grid/order/schema'
import { isNewKey, type TypedLine } from '../../../../lib/lines-grid/order/typed'
import type { RowResult } from '../../../../lib/lines-grid/model'
import type { GridRowCode } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { Locale } from '../../../../lib/i18n/locales'
import type { ChangeRules, OrderRecord, RuleLine, Verdict } from '../api'
import { shownLinesOf } from '../model'
import type { PortalPriceCheck } from '../price-check'
import type { AskVerdict, PortalLineAsk } from './api'

/**
 * Session 2 PR 4 (N10, O1; design 3 and 7) — the customer's own side of a confirmed order's Lines grid, pure: its order read and its new
 * lines as the grid's rows, what each cell may be asked, its own prices beside the factory's (a person with the price right only).
 */

/** The order read names a line's colour without its id: this stands for "its own colour", so that asking it again is a pick like any other. */
export const OWN_COLOUR = 'own'

/** The order's lines (never a charge line) as the grid's rows read them. `note` of the read is the floor's: never taken. */
export function portalLinesIn(record: Pick<OrderRecord, 'lines'>, known: (styleId: string) => KnownProduct | null): OrderLineIn[] {
  return shownLinesOf(record.lines).map((line) => {
    const product = line.style?.id ? known(line.style.id) : null
    return {
      id: line.id,
      seq: line.seq,
      product: line.style ? { id: line.style.id ?? null, name: line.style.name.trim() || line.style.code, code: line.style.code, own: product?.ownLabel ?? null } : null,
      words: line.style ? null : line.description,
      kind: productTypeOf(product?.productType),
      kindName: product?.kindName ?? null,
      picture: line.picture?.small?.url ?? product?.picture ?? null,
      colour: line.colourway ? { id: OWN_COLOUR, name: line.colourway.name || line.colourway.code } : null,
      colourText: null,
      material: line.materialText ?? line.material?.name ?? null,
      madeToMeasure: line.kind === 'MADE_TO_MEASURE',
      person: line.measurement?.riderName ?? null,
      // An older line carries the customer's words in its description.
      // A line made for a return says so here ("Replacement for return #4 line 10"): nothing else on the page does.
      note: line.customerNote ?? (line.style ? (typedDescriptionOf(line) ?? (ownHeadOf(line.description ?? '').replace(/[:,] $/, '') || null)) : null),
      shipTo: line.shipTo,
      shipToAddressId: line.shipToAddressId ?? null,
      filesCount: line.filesCount ?? 0,
      sizes: line.sizes.map((size) => ({ size: size.size, pieces: size.ordered })),
      pieces: line.quantity,
      sizeText: line.sizeText ?? null,
      status: line.status,
      takenOut: line.takenOut === true,
    }
  })
}

export const portalAsksIn = (asks: readonly PortalLineAsk[], known: (styleId: string) => KnownProduct | null): OrderAskIn[] => asks.map((ask) => askInOf(ask, ask.style ? known(ask.style.id) : null))

// ---- what may be asked --------------------------------------------------------------------------------------------------------------------
/** The sizes of a line that cannot change any more, each with why. */
export const fixedSizesOf = (rule: Pick<RuleLine, 'frozen'>): Readonly<Record<string, Words>> => Object.fromEntries((rule.frozen ?? []).filter((entry) => entry.freeze.state === 'BLOCKED').map((entry) => [entry.size, entry.freeze.words]))

/** Whether some size of the order is fixed: the strip over the lines says so. */
export const someFixed = (rules: Pick<ChangeRules, 'lines'> | null): boolean => (rules?.lines ?? []).some((line) => Object.keys(fixedSizesOf(line)).length > 0)

/** A line's product as the change rules offer it: its sizes, its own colour and the other ones. */
export function askRulesOf(rule: RuleLine | undefined): LineAskRules | null {
  if (!rule) return null
  const own = rule.colourway ? [{ id: OWN_COLOUR, name: rule.colourway.name || rule.colourway.code }] : []
  const fixed = fixedSizesOf(rule)
  return { ...(Object.keys(fixed).length > 0 ? { fixed } : {}), sizes: rule.sizes.filter((size) => size.offered || size.quantity > 0).map((size) => size.size), colours: [...own, ...(rule.colourways ?? []).map((colour) => ({ id: colour.id, name: colour.name || colour.code }))] }
}

const verdictOf = (rule: RuleLine, cell: string): Verdict => (cell === 'note' ? (rule.note ?? rule.change) : cell === 'material' ? (rule.material ?? rule.change) : cell === 'deliver' ? (rule.address ?? rule.change) : rule.change)

export interface HeldContext {
  /** May this person ask for changes at all; its words when not. */
  readonly askHeld: string | null
  /** May this person change the values of the own columns; its words when not. */
  readonly ownHeld: string | null
  /** May this person type the customer's own price; its words when not. */
  readonly priceHeld: string | null
  /** The change rules; `reading`: what to say while there are none. */
  readonly rules: Pick<ChangeRules, 'change' | 'lines'> | null
  readonly reading: string
  /** Whether the order takes new lines now (a waiting one can be changed then), in words when not. */
  readonly newHeld: string | null
  readonly locale: Locale
  readonly t: (key: string) => string
}

/** Why this cell takes no change now, in words with the way on; null: it does. */
export function heldOfCell(row: TypedLine, cell: string, context: HeldContext): string | null {
  const { t, locale, rules } = context
  if (cell.startsWith('own:')) return isOrderLine(row) ? context.ownHeld : (context.askHeld ?? (row.state === 'REFUSED' ? t('order.refusedStays') : context.newHeld))
  if (cell === 'price:brand') return context.priceHeld
  if (context.askHeld) return context.askHeld
  if (!isOrderLine(row)) return isNewKey(row.id) ? null : row.state === 'REFUSED' ? t('order.refusedStays') : context.newHeld
  if (row.madeToMeasure && (cell === 'size' || cell === 'pieces')) return t('order.mtmStays')
  const rule = rules?.lines.find((entry) => entry.lineId === row.lineId)
  if (!rules || !rule) return rules && !rules.change.possible ? rules.change.words[locale] : context.reading
  const verdict = verdictOf(rule, cell)
  if (!verdict.possible) return verdict.words[locale]
  // The size of this row is fixed: its cell says why, before anything is typed.
  return (cell === 'size' || cell === 'pieces') && row.size !== null ? (fixedSizesOf(rule)[row.size]?.[locale] ?? null) : null
}

// ---- money: a person with the price right only -----------------------------------------------------------------------------------------------
/**
 * The factory's price of each line and the customer's own. MONEY WALL: null without the price right — then the grid has no price column,
 * and nothing says that one is missing.
 */
export function portalPricesOf(record: Pick<OrderRecord, 'lines' | 'seesPrices' | 'order'>, check: Pick<PortalPriceCheck, 'lines'> | null, types: boolean): OrderGridPrices | null {
  if (!record.seesPrices) return null
  const own = new Map((check?.lines ?? []).map((line) => [line.lineId, line.row?.unitPrice ?? null]))
  return { currency: record.order.currency, typesBrand: types, typesFactory: false, byLine: Object.fromEntries(shownLinesOf(record.lines).map((line) => [line.id, { brand: own.get(line.id) ?? null, factory: line.unitPrice ?? null }])) }
}

// ---- the answers of "Ask the factory" --------------------------------------------------------------------------------------------------------
/** A refused new line, in its cell: what it is about, in the server's words (the reader's language). */
export function refusedAsk(verdict: Extract<AskVerdict, { ok: false }>, row: Pick<AskRowInput, 'ownValues'>, locale: Locale): RowResult {
  let cell: string | null = null
  for (const issue of verdict.issues) cell ??= cellOfIssue(issue.path, row)
  return { key: verdict.key, ok: false, cell: cell ?? (CELL_OF_CODE as Readonly<Record<string, string>>)[verdict.code as GridRowCode] ?? (verdict.code === 'MTM_ONE_PERSON' ? 'pieces' : 'product'), words: verdict.words[locale] }
}
