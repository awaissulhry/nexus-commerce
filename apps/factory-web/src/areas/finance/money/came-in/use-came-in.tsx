'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { findCustomers, findOrders, openItemsRead, recordPayment, takePaymentBack, type AheadOrder, type OpenItem, type Payment } from '../../_shared/api'
import { abilitiesOf, amountText, knownName, money, readProblem, companyToday, writeProblem } from '../../_shared/model'
import { asDeposit, bookOf, cameInHeld, depositGoes, placedOf, sameMoney, softLocked, splitOf, takeBackProblem, wordsOf, type CameInDraft, type CameInStart } from './model'
import { CameInWindow, type CameInModel } from './view/CameInWindow'

/**
 * "Money came in": the one window for money of a customer, wherever it is opened — Money, an invoice, a customer who has not paid, a
 * customer's "I paid". One press writes the money and places it; the message has its Undo, which takes the whole payment back. `open` takes
 * what the page knows already; `element` is drawn anywhere on the page.
 */
export function useCameIn(options: { /** The page reads itself again; the message waits for it, so that both say the same. */ readonly onBooked?: (payment: Payment) => void | Promise<unknown>; readonly onClose?: () => void } = {}): { readonly open: (start?: CameInStart) => void; readonly element: ReactNode } {
  const [start, setStart] = useState<CameInStart | null>(null)
  const latest = useRef(options)
  latest.current = options
  const open = useCallback((next?: CameInStart) => setStart(next ?? {}), [])
  const close = () => {
    setStart(null)
    latest.current.onClose?.()
  }
  return {
    open,
    element: start ? (
      <WithMessages namespaces={['finance-money', 'finance-desk', 'finance']}>
        <CameIn start={start} onClose={close} onBooked={async (payment) => void (await latest.current.onBooked?.(payment))} />
      </WithMessages>
    ) : null,
  }
}

/** The longest the message waits for the page to read itself again. */
const READ_WAIT_MS = 3000

function CameIn({ start, onClose, onBooked }: { readonly start: CameInStart; readonly onClose: () => void; readonly onBooked: (payment: Payment) => Promise<void> }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('finance-money')
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const can = abilitiesOf(session.permissions)
  const companyId = session.company?.id ?? null
  const today = companyToday()
  const first = start.invoiceId ?? null
  const [draft, setDraft] = useState<CameInDraft>({ customer: start.customer ?? null, amount: start.amount ? amountText(start.amount, locale) : '', day: start.day && start.day <= today ? start.day : today, way: 'BANK_TRANSFER', words: wordsOf(start.words), typed: null })
  const [customers, setCustomers] = useState<CameInModel['customers']>({ q: '', found: null, problem: null })
  const [items, setItems] = useState<{ value: OpenItem[] | null; problem: string | null; within?: number | null; orders?: AheadOrder[] }>({ value: null, problem: null })
  const [asks, setAsks] = useState<{ same: boolean; lock: boolean }>({ same: false, lock: false })
  const [lockReason, setLockReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CameInModel['problem']>(null)
  // One key for one window: pressed again after a lost answer, the money is written once. Another content is another press.
  const key = useRef(newIdempotencyKey())
  const readId = useRef(0)

  const search = useCallback(
    async (q: string) => {
      const id = ++readId.current
      setCustomers((current) => ({ ...current, q }))
      try {
        // An order's number says whose money it is, as a name does.
        const [found, orders] = await Promise.all([findCustomers(api, q, companyId), can.viewOrders && /\d/.test(q) && q.trim().length > 2 ? findOrders(api, q, companyId).catch(() => []) : []])
        const byOrder = orders.map((row) => ({ id: row.partyId, name: row.partyName, companyId: row.companyId, order: { id: row.id, number: row.number, reference: row.customerRef }, sub: '' }))
        if (id === readId.current) setCustomers({ q, found: [...byOrder, ...found.slice(0, 8).map((row) => ({ id: row.id, name: knownName(row), companyId: row.companyId ?? companyId ?? '', sub: [row.code, row.vatNumber].filter(Boolean).join(' · ') }))], problem: null })
      } catch (error) {
        if (id === readId.current) setCustomers({ q, found: null, problem: readProblem(error) })
      }
    },
    [api, companyId],
  )
  const customer = draft.customer
  const readItems = useCallback(async () => {
    if (!customer) return
    setItems({ value: null, problem: null })
    try {
      const { items: value, orders, closeWithin } = await openItemsRead(api, customer.companyId, customer.id)
      setItems({ value, problem: null, within: closeWithin, orders })
      // Opened from a paper: what it still asks is the amount, until a person types another.
      const from = first ? value.find((item) => item.id === first) : undefined
      if (from?.openAmount) setDraft((current) => (current.amount === '' ? { ...current, amount: amountText(from.openAmount!, locale) } : current))
    } catch (error) {
      setItems({ value: null, problem: readProblem(error) })
    }
  }, [api, customer?.id, customer?.companyId, first, locale])
  useEffect(() => {
    if (customer) void readItems()
    else void search('')
  }, [readItems])

  const change = (next: Partial<CameInDraft>) => {
    key.current = newIdempotencyKey()
    setProblem(null)
    setAsks((current) => ({ same: false, lock: next.day === undefined ? current.lock : false }))
    // Another amount is another question: which paper was named, and what the bank kept, go with it.
    setDraft((current) => ({ ...current, ...(next.amount === undefined ? {} : { paper: null, kept: false, order: current.order?.first ? current.order : undefined }), ...next }))
  }

  const book = async (notTheSame: boolean) => {
    if (busy || !items.value || cameInHeld(draft, items.value, today, first, items.within ?? 0, items.orders)) return
    setBusy(true)
    setProblem(null)
    try {
      const payment = await recordPayment(api, bookOf(draft, items.value, start, { notTheSame, lockReason: asks.lock ? lockReason : '', within: items.within ?? null, orders: items.orders ?? [] }), key.current)
      // The page under it reads itself first (a slow read is not waited for), then the window goes: it makes the page and the message inert.
      await Promise.race([onBooked(payment).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, READ_WAIT_MS))])
      onClose()
      const papers = payment.placedOn.length
      const { papers: onPapers, ahead } = splitOf(draft, items.value, items.orders ?? [], first, items.within ?? 0)
      const plan = placedOf(onPapers, items.value, first, items.within ?? 0)
      const deposit = depositGoes([...items.value.filter((item) => (plan[item.id] ?? 0) > 0), ...(ahead ? [asDeposit(ahead)] : [])], draft.day)
      const said = [t(papers === 0 ? 'in.done.none' : 'in.done.on', { amount: money(payment.amount, payment.currency, locale), customer: draft.customer!.name, count: papers }), ...(deposit ? [t(`in.done.${deposit.key}`, { number: deposit.number })] : [])].join(' ')
      // Without the right to take money out of the books there is no way back here: said plainly, with no Undo.
      if (!can.voidPayments) toast(said, 'success')
      else
        doneWithUndo({
          message: said,
          undo: async (undoKey) => void (await takePaymentBack(api, payment.id, { reason: t('back.undone') }, undoKey)),
          undone: t('back.done'),
          refusal: (error) => t(takeBackProblem(error) ?? 'back.no.other'),
          onAnswer: () => void onBooked(payment),
        })
    } catch (error) {
      if (sameMoney(error)) setAsks((current) => ({ ...current, same: true }))
      else if (softLocked(error)) setAsks((current) => ({ ...current, lock: true }))
      else {
        const words = writeProblem(error)
        setProblem(words)
        if (words.reload) void readItems()
      }
    } finally {
      setBusy(false)
    }
  }

  const model: CameInModel = { draft, today, first, said: !!start.noticeId, customers, items, price: can.price, busy, problem, asks, lockReason, mayTakeBack: can.voidPayments }
  return (
    <CameInWindow
      model={model}
      actions={{
        onChange: change,
        onSearch: (q) => void search(q),
        onPick: (next, orderId) => {
          setItems({ value: null, problem: null })
          change({ customer: next, typed: null, order: orderId ? { id: orderId, first: true } : undefined })
          if (!next) void search('')
        },
        onRetry: () => void readItems(),
        onLockReason: setLockReason,
        onBook: () => void book(false),
        onBookOther: () => void book(true),
        onClose,
      }}
    />
  )
}
