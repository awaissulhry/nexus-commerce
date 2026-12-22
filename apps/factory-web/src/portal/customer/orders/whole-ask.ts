import type { LineShipTo } from '../../../lib/order-draft/schema'
import type { AskBody, ChangeRules, OrderLine } from './api'
import { nothingToSay, type AskChoice, type ImpactView } from './ask-model'

/**
 * The two asks about a whole order that are one answer each, pure: another day (sooner or later, one window) and another address for the
 * order. Which kind of request it is, is the app's own matter: a sooner day is a rush where the factory takes one, every other day and an
 * address are a change of the order.
 */
export type WholeAskId = 'DAY' | 'ADDRESS'

export interface WholeDraft {
  /** YYYY-MM-DD; empty: none picked. */
  readonly day: string
  /** One of the own addresses; `typed` when it was written here. */
  readonly addressId: string
  readonly typed: LineShipTo | null
  readonly note: string
}
export const EMPTY_WHOLE: WholeDraft = Object.freeze({ day: '', addressId: '', typed: null, note: '' })
export const TYPED_ID = 'typed'

const choice = (choices: readonly AskChoice[], kind: AskChoice['kind']): AskChoice | undefined => choices.find((one) => one.kind === kind)
const changeOpen = (choices: readonly AskChoice[]): boolean => {
  const change = choice(choices, 'CHANGE')
  return change !== undefined && (change.possible || change.waiting !== null) // one that waits takes one more
}
const blocked = (freeze: { readonly state: string } | undefined): boolean => freeze?.state === 'BLOCKED'

/** Whether another day, another address can be asked at all now. */
export const mayAskDay = (rules: Pick<ChangeRules, 'frozen'>, choices: readonly AskChoice[]): boolean => choice(choices, 'RUSH')?.possible === true || (changeOpen(choices) && !blocked(rules.frozen?.deliveryDate))
export const mayAskAddress = (rules: Pick<ChangeRules, 'frozen'>, choices: readonly AskChoice[]): boolean => changeOpen(choices) && !blocked(rules.frozen?.shipTo)

/** The lines that go to an own address: they stay there, and the window names them. */
export const ownAddressLines = (lines: readonly Pick<OrderLine, 'id' | 'seq' | 'shipTo'>[]): readonly Pick<OrderLine, 'id' | 'seq' | 'shipTo'>[] => lines.filter((line) => line.shipTo !== null && line.shipTo !== undefined)

/** The pieces that have left already: they went to the address of before, and the window says so. */
export const leftAlready = (lines: readonly Pick<OrderLine, 'sizes'>[]): number => lines.reduce((sum, line) => sum + line.sizes.reduce((of, size) => of + size.shipped, 0), 0)

export type WholeAsk = { readonly kind: 'RUSH' | 'CHANGE'; readonly body: AskBody }

/** What goes to the factory; a key of `portal-order-page` when something is still missing. */
export function wholeAskOf(id: WholeAskId, draft: WholeDraft, facts: { readonly today: string; readonly promise: string | null; readonly choices: readonly AskChoice[]; readonly lines: readonly Pick<OrderLine, 'id' | 'seq' | 'shipTo'>[] }): WholeAsk | { readonly missing: string } {
  const note = draft.note.trim()
  const words = note === '' ? {} : { note }
  if (id === 'ADDRESS') {
    if (draft.typed && draft.addressId === TYPED_ID) return { kind: 'CHANGE', body: { kind: 'CHANGE', shipTo: draft.typed, ...words } }
    return draft.addressId === '' ? { missing: 'wholeAsk.missing.address' } : { kind: 'CHANGE', body: { kind: 'CHANGE', shipToAddressId: draft.addressId, ...words } }
  }
  if (draft.day === '') return { missing: 'wholeAsk.missing.day' }
  if (draft.day <= facts.today) return { missing: 'wholeAsk.missing.past' }
  if (draft.day === facts.promise) return { missing: 'wholeAsk.missing.same' }
  const sooner = facts.promise === null || draft.day < facts.promise
  const rush = choice(facts.choices, 'RUSH')
  if (sooner && rush?.possible) return { kind: 'RUSH', body: { kind: 'RUSH', requestedDate: draft.day, ...words } }
  if (!changeOpen(facts.choices)) return { missing: rush ? 'wholeAsk.missing.onlySooner' : 'wholeAsk.missing.closed' }
  return { kind: 'CHANGE', body: { kind: 'CHANGE', requestedDate: draft.day, ...words } }
}

/**
 * What it means holds nothing to read before it goes: no cost, nothing fixed, and the day that is asked can be met. An address says no day.
 */
export const goesAtOnce = (id: WholeAskId, view: ImpactView): boolean =>
  nothingToSay(view) || (!view.blocked && view.headline.tone === 'success' && view.cost.key === 'ask.impact.noPrice' && (id === 'ADDRESS' || view.earliest?.key === 'ask.impact.earliest'))

/** "3 days later", "1 week sooner" is counted in days; null: no day to compare. */
export function daysMoved(day: string, promise: string | null): number | null {
  if (day === '' || promise === null) return null
  const moved = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${promise}T00:00:00Z`)) / 86_400_000)
  return Number.isFinite(moved) ? moved : null
}
