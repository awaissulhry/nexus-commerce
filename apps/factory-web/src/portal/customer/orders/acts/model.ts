import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { BulkAskKind } from '../../production/bulk/api'
import type { ProductionRow } from '../../production/api'

/**
 * What a customer can do with ONE of its orders, pure: the same list, in the same words and the same order, on a card of the board, on a
 * row of the list and on the order's own page. An act this person may never do is not drawn; one that cannot be done now is grey and says
 * why, but only when the reason passes or the customer can change it: what the factory closed for this customer is not there at all. What
 * waits for the customer has its own button beside it (`waitingButtonOf`).
 */

export type ActId = 'SOONER' | 'NOT_URGENT' | 'WAIT' | 'GO_ON' | 'WRONG' | 'CHANGE' | 'CHAT' | 'AGAIN' | 'SEND' | 'TAKE_BACK' | 'SEND_AGAIN' | 'DELETE'

export interface OrderAct {
  readonly id: ActId
  /** The words' key (`acts.<id>`). */
  readonly words: string
  /** Why not now: a key of this page's words, or the factory's own words. */
  readonly why: { readonly key: string } | { readonly words: string } | null
}

export interface ActTarget {
  readonly id: string
  readonly kind: 'ORDER' | 'REQUEST' | 'DRAFT'
  readonly life: OrderLife
  /** Refused by the factory (its life word is the withdrawn one's). */
  readonly refused?: boolean
  /** Its row in production; null: it is not in production, or its state is not known. */
  readonly row: ProductionRow | null
  /** A sent order the factory has not started: it can be taken back. */
  readonly takeBack?: boolean
}

export interface ActPerson {
  readonly mayMark: boolean
  readonly mayAsk: boolean
  readonly mayWrite: boolean
  readonly mayOrder: boolean
  readonly mayDraft: boolean
  readonly mayChat: boolean
  /** The customer's urgent marks are on. */
  readonly urgencyOn: boolean
  /** The orders in production were read: an order without a row is not started. False: this person's role does not read them. */
  readonly readsWork: boolean
  /** The asks the factory takes from this customer; null: not known yet (its window says it then). */
  readonly asks: readonly BulkAskKind[] | null
  /** Nothing can be sent now (a preview, no connection): in words. */
  readonly held: string | null
}

const IN_WORK: readonly OrderLife[] = ['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP']
/** It left the factory: a problem with it is a complaint, not a problem of the work. */
export const LEFT: readonly OrderLife[] = ['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED']

export function orderActsOf(target: ActTarget, person: ActPerson): OrderAct[] {
  const now = (id: ActId, why: OrderAct['why'] = null): OrderAct => ({ id, words: `acts.${id}`, why: person.held !== null ? { words: person.held } : why })
  const chat = person.mayChat ? [{ id: 'CHAT' as const, words: 'acts.CHAT', why: null }] : []
  if (target.kind === 'DRAFT') return person.mayDraft ? [now('SEND'), now('DELETE')] : []
  if (target.kind === 'REQUEST') {
    if (target.refused) return [...(person.mayDraft ? [now('SEND_AGAIN')] : []), ...chat]
    if (target.life === 'WITHDRAWN') return person.mayDraft ? [now('SEND_AGAIN')] : []
    return [...(person.mayOrder && target.takeBack !== false ? [now('TAKE_BACK')] : []), ...chat]
  }
  const again = person.mayOrder && person.mayDraft ? [now('AGAIN')] : []
  if (LEFT.includes(target.life)) return [...(person.mayWrite ? [now('WRONG')] : []), ...chat, ...again]
  if (!IN_WORK.includes(target.life)) return [...chat, ...again]
  return [
    ...soonerOf(target.row, person).map((act) => now(act.id, act.why)),
    ...waitOf(target.row, person).map((act) => now(act.id, act.why)),
    ...(person.mayWrite ? [now('WRONG')] : []),
    ...(person.mayAsk ? [now('CHANGE')] : []),
    ...chat,
    ...again,
  ]
}

type Told = { readonly id: ActId; readonly why: OrderAct['why'] }

/** "I need it sooner": a mark where the customer marks its own orders, else an ask the factory answers. */
function soonerOf(row: ProductionRow | null, person: ActPerson): Told[] {
  if (person.urgencyOn && person.mayMark) {
    const urgency = row?.urgency ?? null
    if (urgency?.code === 'URGENT') return [{ id: 'NOT_URGENT', why: null }]
    if (urgency?.locked) return []
    if (urgency?.asked) return [{ id: 'SOONER', why: { key: 'why.askedSooner' } }]
    return [{ id: 'SOONER', why: row === null && person.readsWork ? { key: 'why.notStarted' } : null }]
  }
  return person.mayAsk ? [{ id: 'SOONER', why: null }] : []
}

/** "Wait with this order", or go on with one that waits because the customer asked it. */
function waitOf(row: ProductionRow | null, person: ActPerson): Told[] {
  if (!person.mayAsk) return []
  const takes = (kind: BulkAskKind): boolean => person.asks === null || person.asks.includes(kind)
  if (row?.marks.paused) return takes('RESUME') ? [{ id: 'GO_ON', why: null }] : []
  if (row?.marks.onHold || !takes('HOLD')) return []
  return [{ id: 'WAIT', why: row === null && person.readsWork ? { key: 'why.notStarted' } : null }]
}

// ---- the one button that waits -------------------------------------------------------------------------------------------------------

export type WaitingButton =
  | { readonly kind: 'YES'; readonly count: number }
  | { readonly kind: 'SEND' }
  | { readonly kind: 'PACKAGE'; readonly pieces: number }
  | { readonly kind: 'FOR_YOU'; readonly count: number }
  /** The factory said no: change it and send it again. */
  | { readonly kind: 'AGAIN' }

/** The ONE thing on a row that waits for the customer: an answer first, then something to send, then what is open. */
export function waitingButtonOf(input: { readonly kind: ActTarget['kind']; readonly asks: number; readonly forYou: number; readonly ready: number; readonly maySend: boolean; readonly packages: boolean; readonly refused?: boolean }): WaitingButton | null {
  if (input.refused) return input.maySend ? { kind: 'AGAIN' } : null
  if (input.kind === 'DRAFT') return input.maySend ? { kind: 'SEND' } : null
  if (input.asks > 0) return { kind: 'YES', count: input.asks }
  if (input.ready > 0 && input.packages) return { kind: 'PACKAGE', pieces: input.ready }
  return input.forYou > 0 ? { kind: 'FOR_YOU', count: input.forYou } : null
}
