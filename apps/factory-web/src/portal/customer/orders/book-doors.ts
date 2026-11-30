'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { customerSchema, fetchBook, linkOrder, type BookCustomer } from '../book/api'

/**
 * owr-s2-7 step 1 (R3 § 1 A; prototype crm.js `orderCustFact`, rec.js:111 Linked records, portal.js:98, core.js:557, sheet.js bulkcust;
 * S3's book API, owr-s3-1: `GET /portal/brand-book/for-order`, `POST /portal/brand-book/customers/:id/orders`) — "For your customer"
 * on the brand's own order: the customer of the brand's own book it is for, its "Deliver directly" line, and the link door. The book
 * is the brand's: read only in the portal, never in the office's preview of it (the factory reads NOTHING of the book but the delivery
 * name + address the brand puts on an order: S3's OrderDeliverTo). A closed book (the agreement not accepted yet, no right) says
 * nothing: no door, no dead button.
 */

const forOrderSchema = z.object({
  customer: customerSchema.nullable(),
  linkId: z.string().nullable(),
  may: z.object({ manage: z.boolean(), money: z.boolean() }).catch({ manage: false, money: false }),
})
export type ForOrder = z.infer<typeof forOrderSchema>

/** The order as the book names it: a confirmed order (SalesOrder) or a Draft / Sent order (PortalOrderRequest). */
export type BookOrderRef = { readonly recordType: 'SalesOrder'; readonly recordId: string } | { readonly recordType: 'PortalOrderRequest'; readonly recordId: string }

/** GET /portal/brand-book/for-order?salesOrderId=|requestId= — the brand's customer this order is for, or nulls. */
export const fetchForOrder = (api: ApiClient, order: BookOrderRef, signal?: AbortSignal): Promise<ForOrder> =>
  api.get('/portal/brand-book/for-order', { query: order.recordType === 'SalesOrder' ? { salesOrderId: order.recordId } : { requestId: order.recordId }, schema: forOrderSchema, signal })

/** The "Deliver directly" copy of this order's link, in one line ("Via Esempio 1, 20100 Milano, IT"); null: off. */
export function deliverLineOf(customer: BookCustomer | null, linkId: string | null): { readonly name: string; readonly line: string } | null {
  const link = customer && linkId ? customer.orders.find((entry) => entry.id === linkId) : undefined
  const to = link?.deliverTo
  if (!to) return null
  const place = [to.postcode, to.city].filter((part): part is string => !!part && part.trim() !== '').join(' ')
  return { name: to.name, line: [to.lines, place, to.country].filter((part): part is string => !!part && part.trim() !== '').join(', ') }
}

/** The customers the select offers: the book's own, in use (never archived or erased), by name. */
export const bookChoicesOf = (customers: readonly BookCustomer[]): readonly { readonly id: string; readonly name: string }[] =>
  customers
    .filter((customer) => !customer.archivedAt && !customer.erased)
    .map((customer) => ({ id: customer.id, name: customer.name }))
    .sort((a, b) => a.name.localeCompare(b.name))

/** The book's state for one order: off (no right, a preview) · loading · closed (the agreement not accepted, refused) · ready. */
export type OrderBookState = 'off' | 'loading' | 'closed' | 'ready'

export interface OrderBookModel {
  readonly state: OrderBookState
  /** The customer this order is for (null: not linked yet). */
  readonly customer: { readonly id: string; readonly name: string } | null
  /** "The factory delivers directly: …" (the copy on the order), or null. */
  readonly deliver: { readonly name: string; readonly line: string } | null
  /** May link (the book's `manage`). */
  readonly manage: boolean
  /** The customers the select offers (read when the order is not linked and the person may link); null: not read (yet). */
  readonly choices: readonly { readonly id: string; readonly name: string }[] | null
  readonly busy: boolean
  /** The last link's outcome in words (the server's own, else ours): null: none. */
  readonly said: { readonly tone: 'success' | 'danger'; readonly key: string; readonly params?: Record<string, string> } | null
}

export const BOOK_OFF: OrderBookModel = { state: 'off', customer: null, deliver: null, manage: false, choices: null, busy: false, said: null }

/**
 * The page's ONE book read for an order (the order page, the New order window): `enabled` = the portal person may see the book
 * (`portal.brandCustomers.view`) AND this is not the office's preview. `onPick` links the order to a customer (an order belongs to ONE
 * customer; a pick of another one moves it — S3's rule).
 */
export function useOrderBook(input: { readonly api: ApiClient; readonly order: BookOrderRef | null; readonly enabled: boolean }): { readonly model: OrderBookModel; readonly onPick: (customerId: string) => void; readonly reload: () => void } {
  const { api, order, enabled } = input
  const [read, setRead] = useState<{ state: OrderBookState; value: ForOrder | null }>({ state: enabled ? 'loading' : 'off', value: null })
  const [choices, setChoices] = useState<OrderBookModel['choices']>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<OrderBookModel['said']>(null)
  const key = order ? `${order.recordType}:${order.recordId}` : null
  const seq = useRef(0)

  const load = useCallback(() => {
    if (!enabled || !order) {
      setRead({ state: 'off', value: null })
      return
    }
    const mine = ++seq.current
    const controller = new AbortController()
    setRead((now) => (now.value ? now : { state: 'loading', value: null }))
    fetchForOrder(api, order, controller.signal)
      .then((value) => (mine === seq.current ? setRead({ state: 'ready', value }) : undefined))
      // Any refusal (the agreement not accepted: 409 BOOK_NOT_ACCEPTED, no right, offline) leaves the book shut here: no door, calm.
      .catch(() => (mine === seq.current ? setRead({ state: 'closed', value: null }) : undefined))
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, enabled, key])

  useEffect(() => load(), [load])

  // The select's customers: only when the order is not linked yet and the person may link (the book's own read, in use).
  const wantChoices = read.state === 'ready' && read.value !== null && read.value.customer === null && read.value.may.manage
  useEffect(() => {
    if (!wantChoices || choices !== null) return
    const controller = new AbortController()
    fetchBook(api, false, controller.signal)
      .then((book) => setChoices(bookChoicesOf(book.customers)))
      .catch(() => setChoices([]))
    return () => controller.abort()
  }, [api, wantChoices, choices])

  const onPick = useCallback(
    (customerId: string) => {
      if (!order || busy || customerId === '') return
      setBusy(true)
      setSaid(null)
      linkOrder(api, customerId, order)
        .then((answer) => {
          setSaid({ tone: 'success', key: 'book.linked', params: { name: answer.customer.name } })
          load()
        })
        .catch(() => setSaid({ tone: 'danger', key: 'book.linkFailed' }))
        .finally(() => setBusy(false))
    },
    [api, order, busy, load],
  )

  const value = read.value
  const model: OrderBookModel =
    read.state !== 'ready' || !value
      ? { ...BOOK_OFF, state: read.state }
      : {
          state: 'ready',
          customer: value.customer ? { id: value.customer.id, name: value.customer.name } : null,
          deliver: deliverLineOf(value.customer, value.linkId),
          manage: value.may.manage,
          choices,
          busy,
          said,
        }
  return { model, onPick, reload: () => void load() }
}
