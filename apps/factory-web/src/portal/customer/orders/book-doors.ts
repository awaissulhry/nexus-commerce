'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { customerSchema, fetchAgreement, fetchBook, linkOrder, type BookCustomer } from '../book/api'

/**
 * owr-s2-7 step 1 (R3 § 1 A; prototype crm.js `orderCustFact`, rec.js:111 Linked records, portal.js:98, core.js:557, sheet.js bulkcust;
 * S3's book API, owr-s3-1: `GET /portal/brand-book/for-order`, `POST /portal/brand-book/customers/:id/orders`) — "For your customer"
 * on the brand's own order: the customer of the brand's own book it is for, its "Deliver directly" line, and the link door. The book
 * is the brand's: read only in the portal, never in the office's preview of it (the factory reads NOTHING of the book but the delivery
 * name + address the brand puts on an order: S3's OrderDeliverTo). A closed book (the agreement not accepted yet, no right) says
 * nothing: no door, no dead button.
 */

const forOrderSchema = z.object({
  /** owr-b-84: false — the brand has not accepted the agreement in force (the book is shut: no door); absent from an older answer. */
  open: z.boolean().optional(),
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

/** owr-b-84: the read's answer as the book's state: shut (`open: false`, the agreement not accepted) is closed, nothing kept; else ready. */
export const forOrderReadOf = (value: ForOrder): { readonly state: 'closed' | 'ready'; readonly value: ForOrder | null } => (value.open === false ? { state: 'closed', value: null } : { state: 'ready', value })

/** The book's state for one order: off (no right, a preview) · loading · closed (the agreement not accepted, refused) · ready. */
export type OrderBookState = 'off' | 'loading' | 'closed' | 'ready'

export interface OrderBookModel {
  readonly state: OrderBookState
  /** The customer this order is for (null: not linked yet). */
  readonly customer: { readonly id: string; readonly name: string } | null
  /**
   * owr-s2-28 step 6 (look S2-7; prototype crm.js orderCustFact `talkBtns(c, ccMain(c), 'status')`): the same customer as the book reads
   * it — its main contact's WhatsApp, e-mail and phone beside its name, the text of its last order ready. Absent or null: no talk links.
   */
  readonly full?: BookCustomer | null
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
      .then((value) => (mine === seq.current ? setRead(forOrderReadOf(value)) : undefined))
      // owr-b-84: the agreement not accepted answers the STATE (open: false), no longer a 409 on every load. Any refusal (no right, a
      // preview, offline) leaves the book shut here too: no door, calm.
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
          full: value.customer, // owr-s2-28 step 6: the talk links
          deliver: deliverLineOf(value.customer, value.linkId),
          manage: value.may.manage,
          choices,
          busy,
          said,
        }
  return { model, onPick, reload: () => void load() }
}

export type BookChoices = { readonly state: OrderBookState; readonly choices: readonly { readonly id: string; readonly name: string }[]; readonly manage: boolean }
const BOOK_SHUT: BookChoices = { state: 'closed', choices: [], manage: false }

/**
 * gh-c (glitch hunt C13; BASE's sweep): the book's customers for the Orders pages — the agreement first (the one book route open before
 * the brand accepts it, as the book's own page reads it: ../book/use-book.ts), the book only once accepted. Before, every open of Orders
 * asked the book and met 409 `refusal/BOOK_NOT_ACCEPTED`. Any refusal: shut (no door, calm).
 */
export async function readBookChoices(api: ApiClient, signal?: AbortSignal): Promise<BookChoices> {
  try {
    if (!(await fetchAgreement(api, signal)).accepted) return BOOK_SHUT
    const read = await fetchBook(api, false, signal)
    return { state: 'ready', choices: bookChoicesOf(read.customers), manage: read.may.manage }
  } catch {
    return BOOK_SHUT
  }
}

/** owr-s2-7 step 1: the book's customers for a select (the window, the sheet's bulk), read once; a shut book: `closed`. */
export function useBookChoices(input: { readonly api: ApiClient; readonly enabled: boolean }): { readonly state: OrderBookState; readonly choices: readonly { readonly id: string; readonly name: string }[]; readonly manage: boolean } {
  const { api, enabled } = input
  const [book, setBook] = useState<{ state: OrderBookState; choices: readonly { readonly id: string; readonly name: string }[]; manage: boolean }>({ state: enabled ? 'loading' : 'off', choices: [], manage: false })
  useEffect(() => {
    if (!enabled) {
      setBook({ state: 'off', choices: [], manage: false })
      return
    }
    const controller = new AbortController()
    void readBookChoices(api, controller.signal).then((read) => !controller.signal.aborted && setBook(read))
    return () => controller.abort()
  }, [api, enabled])
  return book
}

/**
 * owr-s2-7 step 1 (prototype core.js:647 bulkCust, sheet.js `data-bulkcust`): link the selected orders (confirmed or sent — never a
 * draft) to ONE customer of the book, one after the other; how many went.
 */
export async function linkMany(api: ApiClient, customerId: string, orders: readonly BookOrderRef[]): Promise<number> {
  let linked = 0
  for (const order of orders) {
    try {
      await linkOrder(api, customerId, order)
      linked += 1
    } catch {
      // A refused one (gone, paid on another customer) stays as it was; the count says how many went.
    }
  }
  return linked
}

/** owr-s2-7 step 1 (R5 P3; prototype portal.js:98, core.js:557): the New order window's "For your customer" field. */
export interface DraftBookModel {
  /** off: no book here (no right, a preview) — the window keeps Ship to · closed: the book is shut (the agreement) — Ship to too. */
  readonly state: OrderBookState
  /** The customer the draft is for now ('' : none yet). */
  readonly value: string
  readonly choices: readonly { readonly id: string; readonly name: string }[]
  /** May link (the book's `manage`); else the field reads. */
  readonly manage: boolean
  readonly busy: boolean
  readonly said: OrderBookModel['said']
}

/**
 * The New order window's book (R5 P3: "Ship to becomes 'For your customer'; none chosen = the party's default address"): the book's
 * customers once (the select), the draft's own customer once the draft exists; a pick makes the draft first when there is none
 * (`ensure`), then links it — an order belongs to ONE customer, a second pick moves it (S3's rule). A shut book: `closed` (the window
 * keeps its Ship to: nothing is lost).
 */
export function useDraftBook(input: {
  readonly api: ApiClient
  readonly requestId: string | null
  readonly enabled: boolean
  readonly ensure: () => Promise<string | null>
  /** owr-s2-7 (shared-asks 2026-11-30 03:13; prototype rec.js:153 ccNewOrder): `?forCustomer=<id>` — the brand customer page's New order. */
  readonly preset?: string | null
}): { readonly model: DraftBookModel; readonly onPick: (customerId: string) => void } {
  const { api, requestId, enabled, ensure } = input
  const book = useBookChoices({ api, enabled })
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<OrderBookModel['said']>(null)
  // The customer the window was opened for: shown at once, linked as soon as the draft exists (a draft is made by typing, never by opening
  // the window); a link the draft has already wins, and a customer the book does not offer (archived, another brand's id) is dropped.
  const [pending, setPending] = useState<string | null>(input.preset && input.preset.trim() !== '' ? input.preset : null)
  const [readFor, setReadFor] = useState<string | null>(null)

  const readValue = useCallback(
    (id: string | null, signal?: AbortSignal) => {
      if (!enabled || !id) return
      fetchForOrder(api, { recordType: 'PortalOrderRequest', recordId: id }, signal)
        .then((read) => {
          setValue(read.customer?.id ?? '')
          setReadFor(id)
        })
        .catch(() => undefined)
    },
    [api, enabled],
  )
  useEffect(() => {
    const controller = new AbortController()
    readValue(requestId, controller.signal)
    return () => controller.abort()
  }, [readValue, requestId])

  const link = useCallback(
    async (customerId: string, id: string) => {
      const answer = await linkOrder(api, customerId, { recordType: 'PortalOrderRequest', recordId: id })
      setValue(answer.customer.id)
      setSaid({ tone: 'success', key: 'book.linked', params: { name: answer.customer.name } })
    },
    [api],
  )

  const onPick = useCallback(
    (customerId: string) => {
      setPending(null)
      if (busy || customerId === '' || customerId === value) return
      setBusy(true)
      setSaid(null)
      void (async () => {
        try {
          const id = requestId ?? (await ensure())
          if (!id) return
          await link(customerId, id)
        } catch {
          setSaid({ tone: 'danger', key: 'book.linkFailed' })
        } finally {
          setBusy(false)
        }
      })()
    },
    [busy, value, requestId, ensure, link],
  )

  // The preset goes on the draft once: after the draft's own customer was read (none) and the book says who may link.
  useEffect(() => {
    if (pending === null || book.state === 'loading') return
    if (book.state !== 'ready' || !book.manage || !book.choices.some((choice) => choice.id === pending)) {
      setPending(null)
      return
    }
    if (!requestId || readFor !== requestId || busy) return
    if (value !== '') {
      setPending(null)
      return
    }
    const customerId = pending
    setPending(null)
    setBusy(true)
    link(customerId, requestId)
      .catch(() => setSaid({ tone: 'danger', key: 'book.linkFailed' }))
      .finally(() => setBusy(false))
  }, [pending, book.state, book.manage, book.choices, requestId, readFor, busy, value, link])

  const shown = value !== '' ? value : pending !== null && book.choices.some((choice) => choice.id === pending) ? pending : ''
  return { model: { state: book.state, value: shown, choices: book.choices, manage: book.manage, busy, said }, onPick }
}

/** owr-s2-7 step 1: the selected sheet rows the book may link — a confirmed order or a sent one (never a draft: core.js:647). */
export function bookOrdersOf(rows: readonly { readonly id: string; readonly kind: string }[], keys: readonly string[]): BookOrderRef[] {
  return rows.flatMap((row): BookOrderRef[] => {
    if (!keys.includes(row.id)) return []
    if (row.kind === 'ORDER') return [{ recordType: 'SalesOrder', recordId: row.id }]
    if (row.kind === 'REQUEST') return [{ recordType: 'PortalOrderRequest', recordId: row.id }]
    return []
  })
}
