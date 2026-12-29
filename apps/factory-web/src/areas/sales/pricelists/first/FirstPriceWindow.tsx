'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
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

const TOOK_MS = 10_000

export interface FirstPriceWindowProps {
  readonly companyId: string
  /** The product it is about; null: it is picked in the window, among the ones that have no price. */
  readonly styleId: string | null
  /** The customer whose order asks for it: chosen already for "one customer". */
  readonly customer?: FirstPriceModel['customer']
  readonly onClose: () => void
  /** A price was written, or taken back: the page reads again. */
  readonly onDone: () => void
  readonly onWhole?: () => void
}

/** "What does it cost?" of one product, opened from "Get the factory ready" and from the product: one press writes the price, with its Undo. */
export function FirstPriceWindow({ companyId, styleId, customer: asks = null, onClose, onDone, onWhole }: FirstPriceWindowProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const p = useFirstPriceWords()
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  /** What the window knows without a product: who may, and the products that have no price. Never asked when the page says the product. */
  const [open, setOpen] = useState<FirstPrice | null>(null)
  /** The same of the product it is about. */
  const [about, setAbout] = useState<FirstPrice | null>(null)
  const [reading, setReading] = useState<{ readonly open: Reading; readonly about: Reading }>({ open: 'reading', about: 'reading' })
  const [picked, setPicked] = useState<PricedProduct | null>(null)
  const [typed, setTyped] = useState('')
  const [chosen, setChosen] = useState<Whose | null>(null)
  const [customers, setCustomers] = useState<FirstPriceModel['customers']>([])
  const [customer, setCustomer] = useState<FirstPriceModel['customer']>(asks)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  // One key while the body is the same: a press after a lost answer never writes it twice.
  const key = useRef<{ body: string; key: string } | null>(null)

  const productId = styleId ?? picked?.id ?? null
  const partyId = customer?.id ?? null
  // Who keeps the prices of some customers alone types one customer's; so does who opens a product that has its price for every customer.
  const known = about ?? open
  const whose: Whose = chosen ?? (known && !known.may.everyone ? 'one' : 'everyone')
  const listFor = whose === 'one' ? partyId : null
  useEffect(() => {
    if (styleId !== null) return
    const abort = new AbortController()
    setReading((now) => ({ ...now, open: 'reading' }))
    readFirstPrice(api, { companyId, partyId: listFor ?? undefined }, abort.signal).then(
      (read) => {
        setOpen(read)
        setReading((now) => ({ ...now, open: 'ready' }))
        // One product without a price: it is the one.
        if (read.products.length === 1) setPicked((now) => now ?? read.products[0]!)
      },
      () => (abort.signal.aborted ? undefined : setReading((now) => ({ ...now, open: 'failed' }))),
    )
    return () => abort.abort()
  }, [api, companyId, styleId, listFor, round])
  const opened = useRef(false)
  useEffect(() => {
    if (productId === null) return
    const abort = new AbortController()
    setReading((now) => ({ ...now, about: 'reading' }))
    readFirstPrice(api, { companyId, styleId: productId, partyId: partyId ?? undefined }, abort.signal).then(
      (read) => {
        setAbout(read)
        setReading((now) => ({ ...now, about: 'ready' }))
        if (read.product) setPicked(read.product)
        // Decided once, as the window opens: a choice never moves by itself under a price that is typed.
        // A customer with a list of their own does not get the price for every customer: theirs is the one that helps.
        if (!opened.current && styleId !== null && (read.everyone?.no === 'PRICED' || (asks !== null && read.customer?.list != null)) && read.may.customer) setChosen('one')
        opened.current = true
      },
      () => (abort.signal.aborted ? undefined : setReading((now) => ({ ...now, about: 'failed' }))),
    )
    return () => abort.abort()
  }, [api, companyId, styleId, productId, partyId, round])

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

  // The answer of another product is never read as this one's.
  const answer = about?.product && about.product.id === productId ? about : productId === null ? open : open && { ...open, everyone: null, customer: null }
  const products = open?.products ?? []
  const model: FirstPriceModel = {
    prefix: companyPrefix(session.company?.code ?? ''),
    reading: reading.open === 'failed' || reading.about === 'failed' ? 'failed' : productId === null ? reading.open : reading.about,
    answer,
    product: picked,
    picks: styleId === null && !(whose === 'everyone' && products.length === 1 && picked?.id === products[0]!.id),
    products,
    typed,
    whose,
    customers,
    customer,
    busy,
    problem,
  }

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
          undo: async (undoKey) => {
            const { took } = await takeFirstPriceBack(api, entryId, undoKey)
            if (took === 0) return 'undone'
            // Gone from the list, and somebody ordered with it meanwhile: said together, long enough to be read.
            toast(p('done.took', { count: took }), 'warning', { duration: TOOK_MS })
            return 'said'
          },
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
        onProduct: (id) => setPicked((now) => products.find((row) => row.id === id) ?? now),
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
