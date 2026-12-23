'use client'

import type { ApiClient } from '../../../../../lib/api/client'
import type { MessageCardActions, MessageCardModel } from '../../../../../lib/order-message/model'
import type { By, OrderMessage } from '../../../../../lib/order-message/schema'
import { useOrderMessage } from '../../../../../lib/order-message/use-order-message'
import { useOrderSeen } from '../../../../../lib/order-seen/use-order-seen'
import { opensWaits, type WaitAct, type WaitDoors } from '../../../../../lib/order-waits/model'
import type { OrderWaits } from '../../../../../lib/order-waits/schema'
import { useWaitsWindow } from '../../../../../lib/order-waits/use-waits-window'
import type { RecordTab } from '../../model'

/**
 * N14 · N15 · N32 (owner round 2026-12-17, Session 3 PR 2) — what the office's order page holds beside the order for the round's three
 * wishes: the message card (who, when, the whole text, the files), the mark "not read" (opening the page reads it, once) and the window
 * "Things that wait" with a door for every kind. The order read carries the facts; this hook asks nothing but the files' links and the
 * mark.
 */
export interface OrderPageModel {
  readonly message: { readonly model: MessageCardModel | null; readonly actions: MessageCardActions }
  /** Reply opens the order's chat: only for a reader with the chat right. */
  readonly mayReply: boolean
  /** "Mark as not read" / "Mark as read" of the page's ⋯; null: none here. */
  readonly mark: ((unread: boolean) => void) | null
  readonly unread: boolean
  readonly waits: {
    readonly rows: OrderWaits | null
    /** The customer's short name (null: none on this order). */
    readonly other: string | null
    readonly open: boolean
    readonly onShow: () => void
    readonly onClose: () => void
    readonly doors: WaitDoors
    /** "All changes": the Changes tab; null: the reader has none. */
    readonly onAllChanges: (() => void) | null
  }
}

/** The office's doors of a waiting row (contract § 9.1), each to the tab or window that exists; a tab this reader has not: words only. */
export function officeWaitDoorsOf(input: { readonly tabs: readonly RecordTab[]; readonly toTab: (tab: RecordTab, anchor?: string) => void; readonly openRequest: ((id: string) => void) | null; /** Opens "Set the price"; null: this reader does not set prices. */ readonly setPrice?: (() => void) | null; /** The page of our quote that answers a sent order; left out: none is read here. */ readonly quoteHref?: ((quoteId: string) => string) | null }): WaitDoors {
  const tab = (to: RecordTab, anchor?: string) => (): WaitAct => (input.tabs.includes(to) ? { run: () => input.toTab(to, anchor) } : null)
  return {
    // The customer's yes to new dates is on Production with the dates; every other yes waits in Changes.
    APPROVAL: (row) => (row.kind === 'REPROMISE' ? tab('production', 'dates')() : tab('changes')()),
    CHANGE_REQUEST: (row) => (input.openRequest ? { run: () => input.openRequest?.(row.door.id) } : tab('changes')()),
    LINES: tab('lines'),
    TASK: tab('files'),
    // A question from the floor: "Asked by the floor", with their reply, is on Production.
    MESSAGE: tab('production'),
    FILE_ASK: tab('files'),
    SHIPMENT: tab('shipments'),
    PAYMENT: tab('money'),
    PAYMENT_NOTICE: tab('money'),
    PROBLEM: tab('production'),
    ACCEPTANCE: tab('changes', 'confirmation'),
    PROMISE: tab('production', 'dates'),
    // A worker's question to the designer: its row (Give it to …, the answer) stands in Asks & changes.
    FLOOR_ASK: tab('changes'),
    // Who sets prices opens the window; anyone else reads the words (the order's lines say who has it).
    PRICE: () => (input.setPrice ? { run: input.setPrice } : null),
    // Our offer that answers the sent order is a quote of its own; the page names it with its link.
    // The customer's answer to the first piece is written on Production.
    FIRST_PIECE: tab('production'),
    QUOTE: (row) => (input.quoteHref ? { href: input.quoteHref(row.door.id) } : null),
  }
}

/** The facts of N14 and N32 a read carries: an order's, or a Draft / Sent order's (`request`). */
export interface PageFacts {
  readonly waits?: OrderWaits
  readonly message?: OrderMessage | null
  /** N9: who chose the order's picture, and when. */
  readonly pictureSetBy?: By | null
  readonly pictureSetAt?: string | null
}

export function useOrderPage(input: {
  readonly api: ApiClient
  readonly kind: 'ORDER' | 'REQUEST'
  readonly id: string
  /** The read's facts; null while it is not there. */
  readonly facts: PageFacts | null
  /** Opening it marks it read (an order, a Sent order; never a draft nobody sent). */
  readonly seen: boolean
  readonly customer: string | null
  /** The factory's own company name ("Seed Factory A"). */
  readonly factory: string | null
  readonly permissions: readonly string[]
  readonly search: { get(name: string): string | null } | null | undefined
  readonly doors: WaitDoors
  readonly onAllChanges: (() => void) | null
}): OrderPageModel {
  const { api, facts } = input
  const seen = useOrderSeen({ api, door: 'office', kind: input.kind, id: input.id, ready: facts !== null, enabled: input.seen })
  const message = useOrderMessage({
    api,
    message: facts?.message,
    facts: { door: 'office', customer: input.customer, factory: input.factory, isNew: seen.isNew, unread: seen.unread },
    onReply: null, // the view gives the frame's chat (`mayReply`)
    onMark: seen.mark,
  })
  const shown = useWaitsWindow(opensWaits(input.search))
  return {
    message,
    mayReply: input.permissions.includes('threads.read'),
    mark: seen.mark,
    unread: seen.unread,
    waits: { rows: facts?.waits ?? null, other: input.customer, open: shown.open, onShow: shown.show, onClose: shown.close, doors: input.doors, onAllChanges: input.onAllChanges },
  }
}

/**
 * What the server sends on the order's READ only (contract § 9.1): a write's own answer may come without them — the page keeps what it
 * showed until its next read, so the button and the card never blink.
 */
export const keepPageFacts = <T extends PageFacts & { readonly id: string }>(known: T | null, next: T): T => {
  if (!known || known.id !== next.id) return next
  return {
    ...next,
    waits: next.waits ?? known.waits,
    message: next.message === undefined ? known.message : next.message,
    pictureSetBy: next.pictureSetBy === undefined ? known.pictureSetBy : next.pictureSetBy,
    pictureSetAt: next.pictureSetAt === undefined ? known.pictureSetAt : next.pictureSetAt,
  }
}

/** A fresh read's page facts laid on the order the page holds (its version, lines and typed work stay as they are). */
export const withPageFacts = <T extends PageFacts>(known: T, fresh: T): T => ({ ...known, waits: fresh.waits, message: fresh.message, pictureSetBy: fresh.pictureSetBy, pictureSetAt: fresh.pictureSetAt })
