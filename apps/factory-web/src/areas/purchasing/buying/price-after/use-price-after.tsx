'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useLocale } from '../../../../lib/i18n/provider'
import { useUndo, type UndoHandle } from '../../../../lib/undo/use-undo'
import { oneDot } from '../model'
import { useBuyingWords } from '../words'
import { missing, priceRefusal, type PriceRefusal, readPriceFacts, readPriceList, takePriceBack, typedFrom, writePrice, type PriceFacts, type PriceList, type PriceOf, type Typed, saidOf, unpaidFrom, type Unpaid } from './model'
import { PriceAfterWindow } from './PriceAfterWindow'

export interface PriceWindowState {
  readonly of: PriceOf
  readonly facts: PriceFacts | null
  readonly failed: boolean
  readonly typed: Typed
  /** What nothing is paid for, and why. */
  readonly unpaid: Unpaid
  readonly busy: boolean
  /** Why the press did not go. */
  readonly problem: PriceRefusal | null
}

/**
 * The price of goods that are here (Buying › Ordered, a delivery's mark, an invoice that came first): the window with every thing and its price, one
 * press, and the Undo of the same seconds an order has. `may`: the person buys, sends orders and sees costs; without it nothing is read.
 */
export function usePriceAfter({ api, may, companyId, supplierId, until, onChanged }: { readonly api: ApiClient; readonly may: boolean; /** Only what came up to this day. */ readonly until?: string | undefined; /** Both: what came from this supplier only. */ readonly companyId?: string | undefined; readonly supplierId?: string | undefined; readonly onChanged: () => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  const comma = locale === 'it'
  const { doneWithUndo } = useUndo()
  const [list, setList] = useState<PriceList | null>(null)
  const [state, setState] = useState<PriceWindowState | null>(null)
  /** Pressed a moment ago, the goods and their order: the goods are gone from the list, and the order says that its price is being written, until the Undo is over. */
  const [presses, setPresses] = useState<readonly (readonly string[])[]>([])
  const going = presses.flat()
  const reading = useRef(0)
  const key = useRef(newIdempotencyKey())

  const load = useCallback(() => {
    if (!may) return
    readPriceList(api, companyId && supplierId ? { companyId, supplierId } : until ? { until } : undefined)
      .then(setList)
      .catch(() => setList((shown) => shown)) // the orders below are the page: this group is not shown when it cannot be read
  }, [api, companyId, may, supplierId, until])
  useEffect(load, [load])

  /** Taken back, or over: the goods and their order of this press speak for themselves again. */
  const free = useCallback((id: string) => setPresses((shown) => shown.filter((ids) => !ids.includes(id))), [])
  /** The message with the Undo of each press, by its order. */
  const bars = useRef(new Map<string, UndoHandle>())
  /** Taken back by its row: the message goes too, for its Undo would ask for what is done already. */
  const takenBack = useCallback(
    (orderId: string) => {
      bars.current.get(orderId)?.end()
      bars.current.delete(orderId)
      free(orderId)
    },
    [free],
  )
  /** What the page asks at the end of the seconds is what it shows then, not what it showed at the press. */
  const now = useRef({ load, onChanged })
  useEffect(() => {
    now.current = { load, onChanged }
  })
  /** These are on their way. When the seconds are over the lists are read once more, and only then the rows speak for themselves again. */
  const goes = useCallback(
    (...ids: readonly string[]) => {
      setPresses((shown) => [...shown, ids])
      setTimeout(() => {
        now.current.load()
        now.current.onChanged()
      }, UNDO_NOTICE_WAIT_MS + 3_500)
      // This press alone: the same goods may have been pressed once more since.
      setTimeout(() => setPresses((shown) => shown.filter((press) => press !== ids)), UNDO_NOTICE_WAIT_MS + 5_000)
    },
    [],
  )

  const open = useCallback(
    (of: PriceOf) => {
      if (!may) return
      const id = ++reading.current
      key.current = newIdempotencyKey()
      setState({ of, facts: null, failed: false, typed: {}, unpaid: {}, busy: false, problem: null })
      readPriceFacts(api, of)
        .then((facts) => (id === reading.current ? setState((current) => (current ? { ...current, facts, typed: typedFrom(facts, comma), unpaid: unpaidFrom(facts, of.invoiceId !== undefined) } : current)) : undefined))
        .catch(() => (id === reading.current ? setState((current) => (current ? { ...current, failed: true } : current)) : undefined))
    },
    [api, comma, may],
  )
  const close = useCallback(() => {
    reading.current += 1
    setState((current) => (current?.busy ? current : null))
  }, [])

  const press = useCallback(async () => {
    const facts = state?.facts
    if (!state || !facts || state.busy || missing(facts, state.typed, state.unpaid) > 0) return
    setState({ ...state, busy: true, problem: null })
    try {
      const which = facts.receipt ? { receiptId: facts.receipt.id } : { purchaseOrderId: facts.order!.id }
      const done = await writePrice(api, { ...which, version: (facts.receipt ?? facts.order)!.version, lines: saidOf(facts, state.typed, state.unpaid) }, key.current)
      goes(...(facts.receipt ? [facts.receipt.id] : []), done.order.id)
      setState(null)
      const number = done.order.number
      const said = done.waitsForYes ? t(done.waitsForYes.approver ? 'price.done.yesOf' : 'price.done.yes', { number, person: done.waitsForYes.approver ?? '' }) : t(`price.done.${facts.lines.every((line) => state.unpaid[line.id]) ? 'FREE' : done.why}`, { number, supplier: facts.supplier.name })
      const bar = doneWithUndo({
        message: oneDot(said),
        undone: t('price.done.back'),
        undo: async (undoKey) => {
          await takePriceBack(api, done, undoKey)
          free(done.order.id)
        },
        onAnswer: () => {
          load()
          onChanged()
        },
      })
      bars.current.set(done.order.id, bar)
      load()
      onChanged()
    } catch (error) {
      // A new try is a new act.
      key.current = newIdempotencyKey()
      setState((current) => (current ? { ...current, busy: false, problem: priceRefusal(error, locale) } : current))
    }
  }, [api, doneWithUndo, free, goes, load, locale, onChanged, state, t])

  const element: ReactNode = state ? (
    <PriceAfterWindow model={state} onType={(id, text) => setState((current) => (current ? { ...current, typed: { ...current.typed, [id]: text }, problem: null } : current))} onUnpaid={(id, why) => setState((current) => (current ? { ...current, unpaid: { ...current.unpaid, [id]: why }, problem: null } : current))} onPress={() => void press()} onRetry={() => open(state.of)} onClose={close} />
  ) : null
  const waiting = (list?.waiting ?? []).filter((row) => !going.includes(row.why === 'NO_ORDER' ? row.receipt.id : row.order!.id))
  return { waiting, more: list?.more ?? false, open, reload: load, going, goes, takenBack, element }
}
