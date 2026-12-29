'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useLocale } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { oneDot } from '../model'
import { useBuyingWords } from '../words'
import { missing, priceRefusal, priceTyped, readPriceFacts, readPriceList, takePriceBack, typedFrom, writePrice, type PriceFacts, type PriceList, type PriceOf, type Typed } from './model'
import { PriceAfterWindow } from './PriceAfterWindow'

export interface PriceWindowState {
  readonly of: PriceOf
  readonly facts: PriceFacts | null
  readonly failed: boolean
  readonly typed: Typed
  readonly busy: boolean
  /** Why the press did not go. */
  readonly problem: string | null
}

/**
 * The price of goods that are here (Buying › Ordered, a delivery's mark, an invoice that came first): the window with every thing and its price, one
 * press, and the Undo of the same seconds an order has. `may`: the person buys, sends orders and sees costs; without it nothing is read.
 */
export function usePriceAfter({ api, may, companyId, supplierId, until, onChanged }: { readonly api: ApiClient; readonly may: boolean; /** Only what came up to this day. */ readonly until?: string | undefined; /** Both: what came from this supplier only. */ readonly companyId?: string | undefined; readonly supplierId?: string | undefined; readonly onChanged: () => void }) {
  const t = useBuyingWords()
  const comma = useLocale() === 'it'
  const { doneWithUndo } = useUndo()
  const [list, setList] = useState<PriceList | null>(null)
  const [state, setState] = useState<PriceWindowState | null>(null)
  /** Pressed a moment ago: the row is gone from the list until the Undo is over. */
  const [going, setGoing] = useState<readonly string[]>([])
  const reading = useRef(0)
  const key = useRef(newIdempotencyKey())

  const load = useCallback(() => {
    if (!may) return
    readPriceList(api, companyId && supplierId ? { companyId, supplierId } : until ? { until } : undefined)
      .then(setList)
      .catch(() => setList((shown) => shown)) // the orders below are the page: this group is not shown when it cannot be read
  }, [api, companyId, may, supplierId, until])
  useEffect(load, [load])

  const open = useCallback(
    (of: PriceOf) => {
      if (!may) return
      const id = ++reading.current
      key.current = newIdempotencyKey()
      setState({ of, facts: null, failed: false, typed: {}, busy: false, problem: null })
      readPriceFacts(api, of)
        .then((facts) => (id === reading.current ? setState((current) => (current ? { ...current, facts, typed: typedFrom(facts, comma) } : current)) : undefined))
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
    if (!state || !facts || state.busy || missing(facts, state.typed) > 0) return
    setState({ ...state, busy: true, problem: null })
    try {
      const which = facts.receipt ? { receiptId: facts.receipt.id } : { purchaseOrderId: facts.order!.id }
      const done = await writePrice(api, { ...which, version: (facts.receipt ?? facts.order)!.version, lines: facts.lines.map((line) => ({ id: line.id, unitPrice: priceTyped(state.typed[line.id])! })) }, key.current)
      const mark = facts.receipt?.id ?? facts.order!.id
      setGoing((ids) => [...ids, mark])
      const free = () => setGoing((ids) => ids.filter((entry) => entry !== mark))
      setTimeout(free, UNDO_NOTICE_WAIT_MS + 5_000)
      setState(null)
      const number = done.order.number
      const said = done.waitsForYes ? t(done.waitsForYes.approver ? 'price.done.yesOf' : 'price.done.yes', { number, person: done.waitsForYes.approver ?? '' }) : t(`price.done.${done.why}`, { number, supplier: facts.supplier.name })
      doneWithUndo({
        message: oneDot(said),
        undone: t('price.done.back'),
        undo: async (undoKey) => {
          await takePriceBack(api, done, undoKey)
          free()
        },
        onAnswer: () => {
          load()
          onChanged()
        },
      })
      load()
      onChanged()
    } catch (error) {
      // A new try is a new act.
      key.current = newIdempotencyKey()
      setState((current) => (current ? { ...current, busy: false, problem: priceRefusal(error) } : current))
    }
  }, [api, doneWithUndo, load, onChanged, state, t])

  const element: ReactNode = state ? (
    <PriceAfterWindow model={state} onType={(id, text) => setState((current) => (current ? { ...current, typed: { ...current.typed, [id]: text }, problem: null } : current))} onPress={() => void press()} onRetry={() => open(state.of)} onClose={close} />
  ) : null
  const waiting = (list?.waiting ?? []).filter((row) => !going.includes(row.why === 'NO_ORDER' ? row.receipt.id : row.order!.id))
  return { waiting, more: list?.more ?? false, open, reload: load, element }
}
