'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { formatMoney } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { findCustomers } from '../../quotes/api'
import { readFirstPrice, setFirstPrice, takeFirstPriceBack, type FirstPrice, type PricedProduct } from './api'
import { heldOf, noOf, priceOf, type FirstPriceModel, type Reading, type Whose } from './model'
import { FirstPriceView } from './view/FirstPriceView'
import { useFirstPriceWords } from './words'

export interface FirstPriceWindowProps {
  readonly companyId: string
  /** The product it is about; null: it is picked in the window, among the ones that have no price. */
  readonly styleId: string | null
  readonly onClose: () => void
  /** A price was written, or taken back: the page reads again. */
  readonly onDone: () => void
  readonly onWhole?: () => void
}

/** "What does it cost?" of one product, opened from "Get the factory ready" and from the product: one press writes the price, with its Undo. */
export function FirstPriceWindow({ companyId, styleId, onClose, onDone, onWhole }: FirstPriceWindowProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const p = useFirstPriceWords()
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const [reading, setReading] = useState<Reading>('reading')
  const [answer, setAnswer] = useState<FirstPrice | null>(null)
  const [products, setProducts] = useState<readonly PricedProduct[]>([])
  const [picked, setPicked] = useState<PricedProduct | null>(null)
  const [typed, setTyped] = useState('')
  const [chosen, setChosen] = useState<Whose | null>(null)
  const [customers, setCustomers] = useState<FirstPriceModel['customers']>([])
  const [customer, setCustomer] = useState<FirstPriceModel['customer']>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  // One key while the body is the same: a press after a lost answer never writes it twice.
  const key = useRef<{ body: string; key: string } | null>(null)

  const about = styleId ?? picked?.id ?? null
  const partyId = customer?.id ?? null
  useEffect(() => {
    const abort = new AbortController()
    setReading('reading')
    readFirstPrice(api, { companyId, styleId: about ?? undefined, partyId: about && partyId ? partyId : undefined }, abort.signal).then(
      (read) => {
        setAnswer(read)
        setReading('ready')
        if (read.product) setPicked(read.product)
        else {
          setProducts(read.products)
          // One product without a price: it is the one.
          if (read.products.length === 1) setPicked(read.products[0]!)
        }
      },
      () => (abort.signal.aborted ? undefined : setReading('failed')),
    )
    return () => abort.abort()
  }, [api, companyId, about, partyId, round])

  // Who keeps the prices of some customers alone types one customer's.
  const whose: Whose = chosen ?? (answer && !answer.may.everyone ? 'one' : 'everyone')
  const seq = useRef(0)
  const find = useCallback(
    (text: string) => {
      const mine = ++seq.current
      findCustomers(api, text, companyId).then(
        (rows) => (mine === seq.current ? setCustomers(rows.map((row) => ({ id: row.id, name: row.tradeName?.trim() || row.legalName }))) : undefined),
        () => undefined,
      )
    },
    [api, companyId],
  )
  useEffect(() => {
    if (whose === 'one') find('')
  }, [whose, find])

  const model: FirstPriceModel = { prefix: companyPrefix(session.company?.code ?? ''), reading, answer, product: picked, picks: styleId === null && (products.length > 1 || (picked === null && products.length > 0)), products, typed, whose, customers, customer, busy, problem }

  const save = () => {
    const unitPrice = priceOf(typed)
    if (heldOf(model) !== null || !picked || !answer || unitPrice === null) return
    const body = { companyId, styleId: picked.id, unitPrice, partyId: whose === 'one' ? partyId : null, listName: p('listName') }
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    setFirstPrice(api, body, key.current.key).then(
      ({ entryId }) => {
        onClose()
        onDone()
        const said = { product: picked.name, price: formatMoney(Number(unitPrice), answer.currency, locale), customer: customer?.name ?? '' }
        doneWithUndo({
          message: p(whose === 'one' ? 'done.one' : answer.notReached > 0 ? 'done.but' : 'done.everyone', said),
          undo: async (undoKey) => void (await takeFirstPriceBack(api, entryId, undoKey)),
          undone: p('done.undone'),
          refusal: (error) => {
            const no = isApiError(error) ? noOf(error) : null
            return no ? p(`no.${no}`, said) : null
          },
          onAnswer: onDone,
        })
      },
      (error: unknown) => {
        setBusy(false)
        const no = isApiError(error) ? noOf(error) : null
        // Read again: what stands in the way is then said with its page, and what was typed stays.
        if (no) setRound((current) => current + 1)
        setProblem(no === 'MEANWHILE' ? 'no.MEANWHILE' : no ? null : isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.failed')
      },
    )
  }

  return (
    <FirstPriceView
      model={model}
      actions={{
        onClose,
        onWhole,
        onSave: save,
        onAgain: () => setRound((current) => current + 1),
        onTyped: (text) => {
          setTyped(text)
          setProblem(null)
        },
        onProduct: (id) => setPicked(products.find((row) => row.id === id) ?? null),
        onWhose: (next) => {
          setChosen(next)
          setProblem(null)
        },
        onCustomer: (id) => setCustomer(customers.find((row) => row.id === id) ?? null),
        onFindCustomer: find,
      }}
    />
  )
}
