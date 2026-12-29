'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { PRICED_ORDERS_READ } from '@nexus/factory-domain/pricing/lives'
import { PRICED_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { ListFilterBar } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter, valuesIn } from '../../../../list-frame/filters/model'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { LINES_GRID_NS } from '../../../../lib/lines-grid/model'
import { unclearIn } from '../../../../lib/lines-grid/numbers'
import { euroWords, sameAmount } from '../../../../lib/prices-sheet/decimal-sum'
import { NS as SHEET_NS, priceTyped, refusalToastOf, typedRefusalOf } from '../../../../lib/prices-sheet/model'
import { usePricesRead } from '../../../../lib/prices-sheet/use-prices-read'
import { keepsPage } from '../../../../lib/leave/unfinished'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useLiveBus } from '../../../../shell/live/use-live'
import { useToast } from '@nexus/ui/components'
import { BarCustomers } from '../../agreed-prices/BarCustomers'
import { readOfficePrices } from '../../prices-by-customer/api'
import { PRICES_BAR, pricesAddressOf, pricesQueryOf, type PricesAddress } from '../../prices-by-customer/model'
import { PricesTop } from '../top/PricesTop'
import { noOf, putAllBack, whyOf, rowsOf, setPrice, showOf, tabOf, type AgreeRow, type Group, type Set as Done, type Show } from './model'
import { AgreeView, pieceOf } from './view/AgreeView'

/**
 * Finance › Prices › Do we agree?, at the address Prices by customer always had (`?tab=&f=`): one read of every line, our price a field that
 * saves by itself, "Take € 190" makes theirs ours, on one line or on all the picked ones, each with its Undo.
 */
export function AgreePage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('finance-prices')
  const sheet = useT(SHEET_NS)
  const numbers = useT(LINES_GRID_NS)
  const life = useT('order-life')
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const address = useMemo(() => pricesAddressOf(params), [params])
  const show = showOf(params?.get('tab'))
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  /** Which of many lines is on its way. */
  const [far, setFar] = useState<{ readonly at: number; readonly all: number } | null>(null)
  /** The lines whose price a hand is at, each in the group it stood in. */
  const [held, setHeld] = useState<ReadonlyMap<string, Group>>(() => new Map())
  const now = useRef(address)
  now.current = address
  const go = useCallback((next: PricesAddress, silent = false) => router.replace(`${pathname}${silent ? `?tab=silent${next.f ? `&f=${encodeURIComponent(next.f)}` : ''}` : pricesQueryOf(next)}`, { scroll: false }), [pathname, router])

  // The whole read, whatever is shown: the counts beside "Show" are of every line.
  const readOf = useCallback((terms: { readonly q: string }, signal: AbortSignal) => readOfficePrices(api, { tab: 'all', q: terms.q, f: now.current.f }, signal), [api])
  const prices = usePricesRead(readOf, 'all', query, address.f)
  useLiveBus({ onChange: (change) => prices.onLive(change.type), onReconnect: prices.onReconnect })
  const load = prices.load
  const bar = listFilter(PRICED_ORDER_FILTERS, {
    term: PRICES_BAR.term(address),
    onTerm: (term) => go({ ...now.current, ...PRICES_BAR.change(now.current, term) }),
    words: { state: (value) => life(`life.${value}`), price: (value) => sheet(`tabs.${value}`) },
  })
  const states = valuesIn(bar.spec, address.f, 'price').join(',')
  const rows = useMemo(() => (prices.read ? rowsOf(prices.read, states ? states.split(',') : [], held) : null), [prices.read, states, held])
  // A picked line that left the read is picked no more.
  useEffect(() => {
    const keys = new Set((rows ?? []).map((row) => row.key))
    setPicked((current) => ([...current].every((key) => keys.has(key)) ? current : new Set([...current].filter((key) => keys.has(key)))))
  }, [rows])

  const mark = (keys: readonly string[], on: boolean) => setBusy((current) => new Set(on ? [...current, ...keys] : [...current].filter((key) => !keys.includes(key))))
  /** Why it did not go: the order's own reason in the reader's language. "Try again" only where another try can help. */
  const said = (error: unknown): string => {
    const no = noOf(error, locale)
    return no.words ?? (no.sheet ? sheet(no.sheet) : t(no.key!))
  }
  const undoAll = (done: readonly Done[], message: string) => {
    const back = done.filter((entry) => entry.was.back !== null)
    if (back.length !== done.length) return toast(message, 'success')
    // Pressed again after a lost answer: what came back already is not asked twice.
    const left = [...back]
    doneWithUndo({
      message,
      undo: (_, say) => keepsPage(() => putAllBack(api, left, t('done.wasFree'), (at, all) => say(t('take.back', { at, all })))),
      refusal: said,
      onAnswer: () => load(true),
    })
  }

  const onPrice = async (row: AgreeRow, text: string): Promise<boolean> => {
    const typed = priceTyped(text)
    if (typed.kind === 'unclear') {
      toast(unclearIn(numbers, typed, locale), 'warning')
      return false
    }
    const why = typed.kind === 'empty' ? 'price' : typedRefusalOf(typed)
    if (typed.kind !== 'value' || why) {
      const words = refusalToastOf(why ?? 'price', 'office')
      toast(sheet(words.key, words.params), words.tone)
      return false
    }
    return change([row], () => typed.value)
  }

  // The browser asks before it closes the page in the middle: a part would have changed, without a word.
  const change = (list: readonly AgreeRow[], priceOf: (row: AgreeRow) => string): Promise<boolean> => keepsPage(() => changeAll(list, priceOf))
  const changeAll = async (list: readonly AgreeRow[], priceOf: (row: AgreeRow) => string): Promise<boolean> => {
    const keys = list.map((row) => row.key)
    mark(keys, true)
    const done: Done[] = []
    let failure: unknown = null
    const why: string[] = []
    // One after the other: each line is its own act on its order, and one refused line never stops the others.
    for (const [index, row] of list.entries()) {
      if (list.length > 1) setFar({ at: index + 1, all: list.length })
      try {
        done.push(await setPrice(api, row, priceOf(row)))
      } catch (error) {
        failure = error
        why.push(`${pieceOf(row)}: ${said(error)}`)
      }
    }
    mark(keys, false)
    setFar(null)
    load(true)
    const [row] = list
    if (list.length === 1 && row) {
      if (failure) toast(said(failure), 'danger')
      else {
        const was = row.line.factory.price
        const price = priceOf(row)
        undoAll(done, was === null || sameAmount(was, price) ? t('done.one', { piece: pieceOf(row), price: euroWords(price, locale) }) : t('done.oneWas', { piece: pieceOf(row), price: euroWords(price, locale), was: euroWords(was, locale) }))
      }
      return !failure
    }
    setPicked(new Set())
    if (done.length > 0) undoAll(done, failure ? t('done.part', { count: done.length, all: list.length, why: whyOf(why, (count) => t('done.more', { count })) }) : t('done.many', { count: done.length }))
    else toast(whyOf(why, (count) => t('done.more', { count })), 'danger')
    return !failure
  }

  return (
    <AgreeView
      top={
        <>
          <PricesTop tab="agree" />
          <ListFilterBar filter={bar} />
          <BarCustomers filter={bar} />
        </>
      }
      model={{
        prefix: companyPrefix(session.company?.code ?? ''),
        rows,
        failed: prices.state === 'failed',
        cut: prices.read?.cut ? PRICED_ORDERS_READ : null,
        show,
        query,
        filtered: address.f !== '' || query.trim() !== '',
        mayChange: session.permissions.includes('orders.manage'),
        picked,
        busy,
        far,
      }}
      actions={{
        onShow: (next: Show) => go({ ...now.current, tab: tabOf(next) }, next === 'silent'),
        onQuery: setQuery,
        onPrice,
        onHeld: (row, on) =>
          setHeld((current) => {
            const next = new Map(current)
            if (on) next.set(row.key, row.group)
            else next.delete(row.key)
            return next
          }),
        onTake: (list) => void change(list, (row) => row.line.own.price!),
        onPick: (keys, on) => setPicked((current) => new Set(on ? [...current, ...keys] : [...current].filter((key) => !keys.includes(key)))),
        onRetry: prices.retry,
      }}
    />
  )
}
