'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useLocale } from '../../../../lib/i18n/provider'
import { useStockWords } from '../words'
import { readCustomerWindow, sayAll, takeInFromCustomer } from './api'
import { comesAsLot, comesShort, numberOf, staysAsked, typed, unread } from './model'
import { CustomerWindow, type CustomerState } from './view/CustomerWindow'

/** "It came…" of a customer's own material: read what is still to come for the order, then one command puts it in stock as theirs. */
export function useCustomerWindow({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const t = useStockWords()
  const comma = useLocale() === 'it'
  const { toast } = useToast()
  const [state, setState] = useState<CustomerState | null>(null)
  const key = useRef(newIdempotencyKey())

  const load = useCallback(
    (orderId: string) => {
      setState({ orderId, facts: null, readFailed: false, came: [], thatIsAll: false, placeId: '', paper: '', busy: false, problem: null })
      readCustomerWindow(api, orderId)
        .then((facts) =>
          setState((current) =>
            current?.orderId === orderId
              ? { ...current, facts, came: facts.lines.map((line) => (comesAsLot(line.item.tracking) ? typed(line.open, comma) : '')), placeId: facts.lines.find((line) => line.place)?.place?.id ?? facts.places[0]?.id ?? '' }
              : current,
          ),
        )
        .catch(() => setState((current) => (current?.orderId === orderId ? { ...current, readFailed: true } : current)))
    },
    [api, comma],
  )
  const open = useCallback(
    (orderId: string) => {
      key.current = newIdempotencyKey()
      load(orderId)
    },
    [load],
  )
  const linesOf = (current: CustomerState) =>
    (current.facts?.lines ?? []).flatMap((line, index) => {
      const quantity = numberOf(current.came[index] ?? '')
      return comesAsLot(line.item.tracking) && quantity !== null && quantity !== '0' ? [{ itemId: line.item.id, itemColourId: line.colour?.id ?? null, quantity, uom: line.uom }] : []
    })
  /** The tick counts only while something of it did not come. */
  const saysAll = (current: CustomerState): boolean => current.thatIsAll && current.facts !== null && comesShort(current.facts.lines, current.came)
  const heldOf = (current: CustomerState): string | null => {
    if (!current.facts) return t('reading')
    const wrong = current.facts.lines.findIndex((line, index) => comesAsLot(line.item.tracking) && (current.came[index] ?? '').trim() !== '' && numberOf(current.came[index]!) === null)
    if (wrong >= 0) {
      const thing = current.facts.lines[wrong]!.item.name
      const why = unread(current.came[wrong]!, { key: 'came.held.number', params: { thing } }, thing)
      return t(why.key, why.params)
    }
    if (linesOf(current).length > 0) return null
    if (!saysAll(current)) return t('came.held.nothing')
    return staysAsked(current.facts.lines, current.came).length === current.facts.lines.length ? t('customer.nothingCame') : null
  }
  const press = async () => {
    if (!state?.facts || state.busy || heldOf(state)) return
    const { facts } = state
    setState({ ...state, busy: true, problem: null })
    try {
      const lines = linesOf(state)
      const all = saysAll(state)
      const asked = staysAsked(facts.lines, state.came).map((line) => [line.item.name, line.colour?.name].filter(Boolean).join(', ')).join('; ')
      if (lines.length === 0) {
        await sayAll(api, facts.order.id, true, key.current)
        setState(null)
        toast(t(asked ? 'customer.saidAllBut' : 'customer.saidAll', { customer: facts.customer.name, number: facts.order.number, things: asked }), 'success')
        return onChanged()
      }
      const done = await takeInFromCustomer(api, { siteId: facts.site.id, partyId: facts.customer.id, orderId: facts.order.id, locationId: state.placeId, supplierDdtNumber: state.paper.trim() || null, ...(all ? { thatIsAll: true } : {}), lines }, key.current)
      setState(null)
      toast(t(all ? (asked ? 'customer.doneAllBut' : 'customer.doneAll') : 'customer.done', { customer: facts.customer.name, number: done.number, things: asked }), 'success')
      onChanged()
    } catch (error) {
      key.current = newIdempotencyKey()
      const problem = t(isApiError(error) ? (error.kind === 'forbidden' ? 'came.problem.forbidden' : 'customer.problem') : 'came.problem.lost')
      setState((current) => (current ? { ...current, busy: false, problem } : current))
    }
  }
  const element: ReactNode = state ? (
    <CustomerWindow
      state={state}
      held={heldOf(state)}
      short={state.facts !== null && comesShort(state.facts.lines, state.came)}
      asked={state.facts ? staysAsked(state.facts.lines, state.came).map((line) => [line.item.name, line.colour?.name].filter(Boolean).join(', ')) : []}
      onCame={(index, value) => setState({ ...state, problem: null, came: (state.facts?.lines ?? []).map((_, at) => (at === index ? value : (state.came[at] ?? ''))) })}
      onNext={(next) => setState({ ...state, ...next })}
      onPress={() => void press()}
      onRetry={() => load(state.orderId)}
      onClose={() => (state.busy ? undefined : setState(null))}
    />
  ) : null
  /** Somebody said "that is all" and it was not: it is still to come. */
  const moreComes = async (row: { readonly orderId: string; readonly number: string }) => {
    try {
      await sayAll(api, row.orderId, false, newIdempotencyKey())
      toast(t('customer.moreComes', { number: row.number }), 'success')
    } catch (error) {
      toast(t(isApiError(error) ? (error.kind === 'forbidden' ? 'came.problem.forbidden' : 'customer.moreProblem') : 'came.problem.lost'), 'danger')
    }
    onChanged()
  }
  return { open, moreComes, element }
}
