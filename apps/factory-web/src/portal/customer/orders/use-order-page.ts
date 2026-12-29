'use client'

import type { ReactNode } from 'react'
import type { MessageCardActions, MessageCardModel } from '../../../lib/order-message/model'
import type { By, OrderMessage } from '../../../lib/order-message/schema'
import { useOrderMessage } from '../../../lib/order-message/use-order-message'
import { useOrderSeen } from '../../../lib/order-seen/use-order-seen'
import { opensWaits, type WaitAct, type WaitDoors } from '../../../lib/order-waits/model'
import type { OrderWaits } from '../../../lib/order-waits/schema'
import { useWaitsWindow } from '../../../lib/order-waits/use-waits-window'
import { usePortalApi, usePortalFrame } from '../../shell/frame'
import type { RecordTab } from './model'
import type { OrderTask } from './order-tasks'

/**
 * N14 · N15 · N32 (owner round 2026-12-17, Session 3 PR 2; pictures 04–06, 08–09) — what the customer's order page (and its Draft / Sent
 * order's) holds for the round's three wishes: "Your message" (who, when, the whole text, the files), the mark "not read" (opening the
 * page reads it, once — never in the office's preview of the portal) and the window "Things that wait" with a door for every kind. The
 * order read carries the facts; this hook asks nothing but the files' links and the mark.
 */
/** The approvals of this order that this person can answer together (never one of them alone). */
export interface YesTogether {
  readonly ids: ReadonlySet<string>
  /** "3 designs need your yes." */
  readonly words: string
  /** "The factory waits for it." */
  readonly under: string
  /** "Look at all 3…" */
  readonly act: string
  readonly onOpen: () => void
}

export interface PortalOrderPageModel {
  readonly message: { readonly model: MessageCardModel | null; readonly actions: MessageCardActions }
  /** "Mark as not read" / "Mark as read"; null: none here (a preview, a draft nobody sent). */
  readonly mark: ((unread: boolean) => void) | null
  readonly unread: boolean
  readonly waits: {
    readonly rows: OrderWaits | null
    readonly open: boolean
    readonly onShow: () => void
    readonly onClose: () => void
    readonly doors: WaitDoors
    /** More than one yes of this person waits here: one row and one window for all of them. */
    readonly together?: YesTogether | null
    /** What a colleague who sees prices answers ("Ask …"), drawn. */
    readonly colleagues?: ReactNode
    /** "All changes": the window "Asks & changes". */
    readonly onAllChanges: () => void
  }
}

/**
 * The customer's doors of a waiting row (contract § 9.1), each to the window or tab that exists: the design's window, the changed order's,
 * every other yes in the ONE answer window of Waiting for you (`?decide=`), the files' and shipments' tabs, the card payment when it can
 * start (else Money), the order's chat for a hand task. What waits on the factory opens "Asks & changes".
 */
export function portalWaitDoorsOf(input: {
  /** A tab of this order's page; null: this reader has none of it. */
  readonly tab: (tab: RecordTab, anchor?: string) => string | null
  /** `/p/<party>/waiting`. */
  readonly waitingHref: string
  /** Waiting for you is this reader's (portal.approvals.view). */
  readonly readsApprovals: boolean
  /** An approval this person can answer now: the ONE answer window, on this page; null: another door. */
  readonly yes?: (approvalId: string) => (() => void) | null
  /** The design that waits: its approval's id and its window. */
  readonly design: { readonly id: string | null; readonly open: (() => void) | null }
  /** The changed order that waits: its approval's id and "Accept the new order". */
  readonly accept: { readonly id: string | null; readonly open: () => void } | null
  /** The frame's open tasks of this order: the counter-offer's own door. */
  readonly tasks: readonly Pick<OrderTask, 'approval' | 'href'>[]
  /** "Pay by card" of a payment that can start now; null: it cannot (Money says how to pay). */
  readonly pay: (depositId: string) => (() => void) | null
  /** The page of our offer that answers the sent order; left out: no offer is read here. */
  readonly quote?: (quoteId: string) => string
  readonly chat: (() => void) | null
  /** The chat at ONE message (a question from the floor); null: the reader has no chat. */
  readonly message: ((messageId: string) => void) | null
  readonly changes: () => void
}): WaitDoors {
  const changes = (): WaitAct => ({ run: input.changes })
  const at = (href: string | null): WaitAct => (href ? { href } : null)
  const files = () => at(input.tab('files'))
  return {
    APPROVAL: (row) => {
      const { id } = row.door
      const yes = input.yes?.(id) ?? null
      if (yes) return { run: yes }
      if (input.design.open && input.design.id === id) return { run: input.design.open, reads: true }
      if (input.accept && input.accept.id === id) return { run: input.accept.open, reads: true }
      return input.readsApprovals ? { href: `${input.waitingHref}?decide=${encodeURIComponent(id)}` } : changes()
    },
    CHANGE_REQUEST: (row) => {
      const offers = row.kind === 'COUNTER' ? input.tasks.filter((task) => task.approval === 'COUNTER_OFFER') : []
      return offers.length === 1 ? { href: offers[0]!.href } : changes()
    },
    LINES: () => at(input.tab('lines')),
    TASK: (row) => (row.kind === 'FILE' || !input.chat ? files() : { run: input.chat }),
    MESSAGE: (row) => (input.message ? { run: () => input.message?.(row.door.id) } : null),
    FILE_ASK: files,
    SHIPMENT: (row) => at(input.tab('shipments', `shipment-${row.door.id}`)),
    PAYMENT: (row) => {
      const pay = input.pay(row.door.id)
      return pay ? { run: pay } : at(input.tab('money'))
    },
    PAYMENT_NOTICE: () => at(input.tab('money')),
    PROBLEM: changes,
    ACCEPTANCE: changes,
    PROMISE: changes,
    FLOOR_ASK: changes, // the office's own: a customer's read never has one
    PRICE: () => at(input.tab('lines')),
    QUOTE: (row) => at(input.quote?.(row.door.id) ?? null),
    // Their word about the first piece is written in the order's chat.
    FIRST_PIECE: () => (input.chat ? { run: input.chat } : null),
  }
}

/** The facts of N14 and N32 the portal's reads carry (the order's beside `picture`; a Draft / Sent order's in `request`). */
export interface PortalPageFacts {
  readonly waits?: OrderWaits
  readonly message?: OrderMessage | null
  readonly pictureSetBy?: By | null
  readonly pictureSetAt?: string | null
}

export function usePortalOrderPage(input: {
  readonly kind: 'ORDER' | 'REQUEST'
  readonly id: string
  /** The read's facts; null while it is not there. */
  readonly facts: PortalPageFacts | null
  /** Opening it marks it read (an order, a Sent order); a draft nobody sent: never. */
  readonly seen: boolean
  readonly search: { get(name: string): string | null } | null | undefined
  readonly doors: WaitDoors
  /** The order's chat; null: the reader has none (no Reply). */
  readonly chat: (() => void) | null
  readonly together?: YesTogether | null
  readonly colleagues?: ReactNode
  readonly onAllChanges: () => void
}): PortalOrderPageModel {
  const api = usePortalApi()
  const { me } = usePortalFrame()
  const { facts } = input
  const seen = useOrderSeen({ api, door: 'portal', kind: input.kind, id: input.id, ready: facts !== null, enabled: input.seen && !me.preview })
  const by = facts?.message?.sentBy ?? null
  const message = useOrderMessage({
    api,
    message: facts?.message,
    facts: { door: 'portal', customer: me.party.name, factory: me.company.name, you: by?.side === 'CUSTOMER' && by.name === me.user.displayName, unread: seen.unread },
    onReply: input.chat,
    onMark: seen.mark,
  })
  const shown = useWaitsWindow(opensWaits(input.search))
  return {
    message,
    mark: seen.mark,
    unread: seen.unread,
    waits: { rows: facts?.waits ?? null, open: shown.open, onShow: shown.show, onClose: shown.close, doors: input.doors, together: input.together ?? null, colleagues: input.colleagues ?? null, onAllChanges: input.onAllChanges },
  }
}
