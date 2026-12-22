'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { depositReceived, findCustomers, getInvoice, listPayments, openItems, recordPayment, type PaymentRow } from '../../_shared/api'
import { downloadText, isStepUpCancelled, useCoalesced, useLive, useStepUp } from '../../_shared/hooks'
import { abilitiesOf, allocationsOf, money, paymentsCsv, paymentsTouched, placedLabel, readProblem, romeToday, writeProblem } from '../../_shared/model'
import { cancelRefund, listRefunds, openRefunds as readOpenRefunds, payRefund, recordRefund, voidRefund, type OpenRefunds, type Refund } from '../refunds/api'
import { openRefundsUnder, refundAbilitiesOf, refundAskOf, refundRowsFrom, refundsCsv, refundsTouched, settlesWords, targetOfNote, type RefundMove, type RefundRow } from '../refunds/model'
import { rowChoices, withoutField } from '../../../../list-frame/filters/model' // N33
import { paymentsAddressOf, paymentsAddressWith, paymentsReads, type PaymentsAddress, type PaymentsListModel, type PickedCustomer, type RecordInput } from './list-model'
import { PaymentsListView } from './view/PaymentsListView'
import { getParty } from '../../../parties/_shared/api' // F-CM-204: `?new=1&party=` names the customer
// B-W2b-425: what is not placed, what came back unpaid by Ri.Ba., the Ri.Ba. batch.
import { csvOf, PAY_DEPTH, scoped } from '../riba/depth'
import { RibaBatch } from '../riba/RibaBatch'
import { ribaUnpaidTile, ribaUnpaidUnder, useRibaUnpaid } from '../riba/unpaid/use-riba-unpaid'
import { notPlacedTile } from '../write-off/model'
import { useNotPlaced } from '../write-off/use-not-placed'

/**
 * `/w/<company>/finance/payments` (SCR-082): reads the payments (50 a page with "Show more"; N33: the filter bar `?f=`, the
 * older `?rows=received|voided` read into it),
 * the tiles (money in this month and what is not placed yet, from the latest 200), keeps them live (a payment recorded,
 * placed or taken back: rows wait behind "N updates · Show"), and records a payment: the customer (search), then their
 * open items, then ONE write — `POST /payments` with its placements, or, when it pays one deposit request, "deposit
 * received" with its TD02 (a fresh authenticator code first). `?new=1&invoice=<id>` opens it with that invoice chosen.
 */
export function PaymentsPage() {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', PAY_DEPTH, 'lists']}>
      <PaymentsContainer />
    </WithMessages>
  )
}

const TILE_LIMIT = 200
const REFUND_PAGE = 50

function PaymentsContainer() {
  const t = useT('finance')
  const d = useT('finance-daily')
  const p = useT(PAY_DEPTH)
  const locale = useLocale()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/finance\/payments\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  // N33: the list drawn and its filter bar, in the address.
  const { rows, refunds: refundRows, f, f2, f3, f4 } = paymentsAddressOf(params)
  const go = (next: Partial<PaymentsAddress>) => router.replace(`${pathname}${paymentsAddressWith(params?.toString() ?? '', next)}`, { scroll: false })
  const companyId = session.company?.id ?? null

  const [list, setList] = useState<PaymentsListModel['list']>({ items: null, more: false, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [tiles, setTiles] = useState<PaymentsListModel['tiles']>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates] = useState(0)
  const [notice, setNotice] = useState<PaymentsListModel['notice']>(null)
  const [dialog, setDialog] = useState<PaymentsListModel['dialog']>(null)
  const [customers, setCustomers] = useState<PaymentsListModel['customers']>({ q: '', items: null, problem: null })
  const [items, setItems] = useState<PaymentsListModel['items']>({ value: null, problem: null })
  const [recorded, setRecorded] = useState<PaymentsListModel['recorded']>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<PaymentsListModel['dialogProblem']>(null)
  const readId = useRef(0)
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  // B-W2a-80: refunds — the tile, the rows view (`?rows=refunds&refunds=all`, N33: its bar `f2`), the dialogs.
  const refundCan = useMemo(() => refundAbilitiesOf(session.permissions), [session.permissions])
  const refundStart = params?.get('refund') ?? null
  const [openRefunds, setOpenRefunds] = useState<OpenRefunds | null>(null)
  const [openProblem, setOpenProblem] = useState<string | null>(null)
  const [refundList, setRefundList] = useState<{ items: Refund[] | null; more: boolean; problem: string | null; cursor: string | null }>({ items: null, more: false, problem: null, cursor: null })
  const [refundDialog, setRefundDialog] = useState<{ start: string | null } | null>(refundStart ? { start: refundStart } : null)
  const [refundMove, setRefundMove] = useState<{ refund: Refund; move: RefundMove } | null>(null)
  const [refundProblem, setRefundProblem] = useState<PaymentsListModel['dialogProblem']>(null)

  const readOpen = useCallback(async () => {
    if (!refundCan.view) return
    try {
      setOpenRefunds(await readOpenRefunds(api))
      setOpenProblem(null)
    } catch (error) {
      setOpenRefunds(null)
      setOpenProblem(readProblem(error))
    }
  }, [api, refundCan.view])

  const refundsId = useRef(0) // N33: the answer of an older filter never takes the place of the new one
  const readRefunds = useCallback(async () => {
    if (rows !== 'refunds' || refundRows === 'open') return
    const id = ++refundsId.current
    setRefundList({ items: null, more: false, problem: null, cursor: null })
    try {
      const page = await listRefunds(api, { view: 'all', f: f2, limit: REFUND_PAGE })
      if (id !== refundsId.current) return
      setRefundList({ items: page.refunds, more: page.nextCursor !== null, problem: null, cursor: page.nextCursor })
    } catch (error) {
      if (id !== refundsId.current) return
      setRefundList({ items: null, more: false, problem: readProblem(error), cursor: null })
    }
  }, [api, rows, refundRows, f2])

  useEffect(() => {
    void readOpen()
  }, [readOpen])
  useEffect(() => {
    void readRefunds()
  }, [readRefunds])

  // gh-b-12: without payments.view the list says so at once and neither it nor the tiles is asked (both answered 403).
  const reads = paymentsReads(can)
  const readTiles = useCallback(async () => {
    if (reads === 'held') return setTiles(null)
    try {
      const page = await listPayments(api, { status: 'RECEIVED', limit: TILE_LIMIT })
      const month = romeToday().slice(0, 7)
      const inMonth = page.payments.filter((row) => row.receivedOn.startsWith(month))
      const sum = (entries: PaymentRow[]) => (can.price ? entries.reduce((total, row) => total + (row.amount ?? 0), 0) : null)
      setTiles({ monthCount: inMonth.length, monthAmount: sum(inMonth) })
    } catch {
      setTiles(null)
    }
  }, [api, can.price, reads])

  const load = useCallback(async () => {
    const id = ++readId.current
    void readTiles()
    if (rows !== 'all') return
    if (reads === 'held') return setList({ items: null, more: false, problem: 'problem.read.forbidden' })
    setList((current) => ({ ...current, problem: null }))
    try {
      const page = await listPayments(api, { f })
      if (id !== readId.current) return
      setList({ items: page.payments, more: page.nextCursor !== null, problem: null })
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setList({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, rows, f, readTiles, reads])

  useEffect(() => {
    setList({ items: null, more: false, problem: null })
    void load()
  }, [load])

  const more = useCallback(async () => {
    if (!cursor) return
    const id = readId.current // N33: a page of an older filter never joins the new rows
    try {
      const page = await listPayments(api, { f, cursor })
      if (id !== readId.current) return
      setList((current) => ({ items: [...(current.items ?? []), ...page.payments.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id !== readId.current) return
      setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }, [api, cursor, f])

  const recount = useCoalesced(() => void readTiles(), 800)
  const rereadRefunds = useCoalesced(() => {
    void readOpen()
    void readRefunds()
  }, 800)
  const live = useLive(
    (change) => {
      if (refundsTouched(change)) rereadRefunds()
      // B-W2b-425 (design page.live "finance.bank.matched → New payments"): a bank line accepted records a payment.
      if (change.type === 'bank_match.accepted') setUpdates((count) => count + 1)
      if (!paymentsTouched(change)) return
      if (change.type.startsWith('payment.')) setUpdates((count) => count + 1)
      recount()
    },
    () => void load(),
  )

  const searchCustomers = useCallback(
    async (q: string) => {
      setCustomers({ q, items: null, problem: null })
      try {
        setCustomers({ q, items: await findCustomers(api, q, companyId), problem: null })
      } catch (error) {
        setCustomers({ q, items: null, problem: readProblem(error) })
      }
    },
    [api, companyId],
  )

  const readItems = useCallback(
    async (customer: PickedCustomer) => {
      setItems({ value: null, problem: null })
      try {
        setItems({ value: await openItems(api, customer.companyId, customer.id), problem: null })
      } catch (error) {
        setItems({ value: null, problem: readProblem(error) })
      }
    },
    [api],
  )

  // `?new=1` (and `&invoice=<id>`): Record payment opens; from an invoice, its customer and company are chosen.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || params?.get('new') !== '1' || !can.recordPayments) return
    opened.current = true
    const invoiceId = params.get('invoice')
    // F-CM-204 (customer MONEY tab, 13-backend §4.3): `?new=1&party=<id>` (no invoice) — Record a payment opens with THAT customer chosen in
    // the page's company (the customer's Money tab: "Record a payment ›"); a party the reader may not read: the dialog opens empty.
    const partyId = invoiceId ? null : params.get('party')
    if (partyId && companyId) {
      void (async () => {
        try {
          const party = await getParty(api, partyId)
          const customer = { id: party.id, name: party.legalName, companyId }
          setDialog({ kind: 'record', step: 1, customer, invoiceId: null })
          void readItems(customer)
        } catch {
          setDialog({ kind: 'record', step: 1, customer: null, invoiceId: null })
          void searchCustomers('')
        }
      })()
      return
    }
    if (!invoiceId) {
      setDialog({ kind: 'record', step: 1, customer: null, invoiceId: null })
      void searchCustomers('')
      return
    }
    void (async () => {
      try {
        const invoice = await getInvoice(api, invoiceId)
        const customer = { id: invoice.buyerPartyId, name: invoice.party.legalName, companyId: invoice.companyId }
        setDialog({ kind: 'record', step: 1, customer, invoiceId })
        void readItems(customer)
      } catch {
        setDialog({ kind: 'record', step: 1, customer: null, invoiceId: null })
        void searchCustomers('')
      }
    })()
  }, [params, can.recordPayments, api, readItems, searchCustomers, companyId /* F-CM-204 */])

  const record = useCallback(
    async (input: RecordInput) => {
      if (busy) return
      setBusy(true)
      setDialogProblem(null)
      const key = newIdempotencyKey()
      try {
        const allocations = allocationsOf(items.value ?? [], input.plan)
        const only = allocations.length === 1 ? allocations[0]! : null
        const request = only?.depositRequestId ? (items.value ?? []).find((item) => item.id === only.depositRequestId) : null
        // One deposit request it pays in full (or up to what the payment holds): "deposit received", with its TD02.
        if (request && only && only.amount === Math.min(input.amount, request.openAmount ?? input.amount)) {
          const body = { depositRequestId: request.id, amount: input.amount, receivedOn: input.receivedOn, externalRef: input.reference, internalNote: input.note || null, issueDepositInvoice: input.issueDepositInvoice }
          if (input.issueDepositInvoice) await ensureFresh('stepUp.sentence.td02')
          const answer = await guard('stepUp.sentence.td02', () => depositReceived(api, body, key))
          setRecorded({ payment: answer.payment, depositInvoice: { required: answer.depositInvoice.required, number: answer.depositInvoice.invoice?.number ?? null, filesPending: answer.depositInvoice.filesPending }, depositOrder: request.orderNumber })
        } else {
          const payment = await recordPayment(api, { companyId: input.customer.companyId, partyId: input.customer.id, amount: input.amount, receivedOn: input.receivedOn, externalRef: input.reference, internalNote: input.note || null, allocations }, key)
          setRecorded({ payment, depositInvoice: null })
        }
        void load()
      } catch (error) {
        if (isStepUpCancelled(error)) return
        const words = writeProblem(error)
        setDialogProblem(words)
        if (words.reload && dialog?.customer) void readItems(dialog.customer)
      } finally {
        setBusy(false)
      }
    },
    [api, busy, items.value, ensureFresh, guard, load, readItems, dialog],
  )

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (list.items ?? []).filter((row) => ids.includes(row.id))
      downloadText(
        `payments-${romeToday()}.csv`,
        paymentsCsv(
          picked,
          can.price,
          {
            header: (column) => t(`csv.${column}`),
            status: (status) => t(`paymentStatus.${status}`),
            placed: (entry) => {
              const label = placedLabel(entry)
              return t(label.key, label.params)
            },
          },
          locale,
        ),
      )
    },
    [list.items, can.price, t, locale],
  )

  // N33: "To make now" is read whole and filtered here (its tile counts the same rows); every refund is filtered by the API.
  const openUnder = openRefundsUnder(openRefunds, withoutField(f2, 'state'), romeToday())
  const refundItems: RefundRow[] | null = refundRowsFrom(refundRows, openUnder, refundList.items)
  const refunds: PaymentsListModel['refunds'] =
    rows === 'refunds'
      ? { prefix, can: refundCan, rows: refundRows, filter: f2, ...(refundRows === 'open' ? { customers: rowChoices(refundRowsFrom('open', openRefunds, null), (row) => (row.kind === 'refund' ? { value: row.refund.partyId, label: row.refund.party.legalName } : { value: row.note.partyId, label: row.note.party.legalName })) } : {}), items: refundItems, problem: refundRows === 'open' ? openProblem : refundList.problem, more: refundRows === 'open' ? false : refundList.more }
      : null

  // B-W2b-425: the tiles and rows of what is not placed and what came back unpaid; the Ri.Ba. batch (`?riba=new|<batch id>`).
  const held = new Set(session.permissions)
  const { notPlaced, readNotPlaced, moreNotPlaced } = useNotPlaced(api, companyId, can.viewPayments, f3)
  const { ribaUnpaid, readRibaUnpaid } = useRibaUnpaid(api, companyId, held.has('receivables.view'))
  const ribaUnder = ribaUnpaidUnder(ribaUnpaid.value, f4, romeToday()) // N33
  const ribaOpen = params?.get('riba') ?? null
  const ribaHeld = !held.has('receivables.view') ? scoped('band.ribaHeld') : !companyId ? 'held.noCompany' : null
  const setRiba = (value: string | null) => {
    const search = new URLSearchParams(params?.toString() ?? '')
    if (value) search.set('riba', value)
    else search.delete('riba')
    const text = search.toString()
    router.replace(text ? `${pathname}?${text}` : pathname)
  }

  const refundTargets = openRefunds ? openRefunds.creditNotesToRefund.map(targetOfNote) : openProblem ? [] : null
  const model: PaymentsListModel = {
    prefix,
    can,
    today: romeToday(),
    companyId,
    rows,
    filter: f,
    list,
    tiles,
    asOf,
    live,
    updates,
    notice,
    dialog,
    customers,
    items,
    recorded,
    busy,
    dialogProblem,
    stepUp,
    refundCan,
    openRefunds: openUnder,
    refunds,
    refundDialog: refundDialog ? { targets: refundTargets, targetsProblem: openProblem, start: refundDialog.start, can: refundCan, today: romeToday(), busy, problem: refundProblem } : null,
    refundMove: refundMove ? { ...refundMove, busy, problem: refundProblem } : null,
    notPlaced: { prefix, price: can.price, filter: f3, items: notPlaced.items, more: notPlaced.more, problem: notPlaced.problem, tile: notPlacedTile(notPlaced.answer) },
    ribaUnpaid: { prefix, price: can.price, filter: f4, customers: rowChoices(ribaUnpaid.value?.items, (row) => ({ value: row.customer.id, label: row.customer.name })), items: ribaUnder?.items ?? null, problem: ribaUnpaid.problem, tile: ribaUnpaidTile(ribaUnder) },
    ribaHeld,
    workOrders: held.has('workorders.view'),
  }

  const refundWrite = async (run: () => Promise<Refund>, words: (refund: Refund) => NonNullable<PaymentsListModel['notice']>) => {
    if (busy) return
    setBusy(true)
    setRefundProblem(null)
    try {
      const refund = await run()
      setRefundDialog(null)
      setRefundMove(null)
      setNotice(words(refund))
      void readOpen()
      void readRefunds()
      void readTiles()
    } catch (error) {
      setRefundProblem(writeProblem(error))
      void readOpen()
    } finally {
      setBusy(false)
    }
  }
  const dropRefundParam = () => {
    if (!params?.get('refund')) return
    const search = new URLSearchParams(params.toString())
    search.delete('refund')
    const text = search.toString()
    router.replace(text ? `${pathname}?${text}` : pathname)
  }

  return (
    <PaymentsListView
      model={model}
      riba={ribaOpen && !ribaHeld ? <RibaBatch key={ribaOpen} prefix={prefix} start={ribaOpen} onClose={() => setRiba(null)} /> : null}
      actions={{
        onRiba: () => setRiba('new'),
        notPlaced: {
          onFilter: (term) => go({ f3: term }), // N33
          onRetry: () => void readNotPlaced(),
          onMore: () => void moreNotPlaced(),
          onOpen: (row) => router.push(`${prefix}/finance/payments/${row.id}`),
          onExport: (ids) => {
            const picked = (notPlaced.items ?? []).filter((row) => ids.includes(row.id))
            const header = [t('csv.date'), t('csv.customer'), t('csv.reference'), ...(can.price ? [t('csv.amount'), p('notPlaced.csv.unplaced')] : []), p('notPlaced.csv.waiting'), p('notPlaced.csv.openItems'), p('notPlaced.csv.withinTolerance')]
            const rowsOut = picked.map((row) => [row.receivedOn, row.party.legalName, row.externalRef, ...(can.price ? [money(row.amount, row.currency, locale), money(row.unplacedAmount, row.currency, locale)] : []), String(row.waitingDays), String(row.openItems), row.writeOffWithinTolerance ? p('notPlaced.csv.yes') : p('notPlaced.csv.no')])
            downloadText(`not-placed-${romeToday()}.csv`, csvOf(header, rowsOut))
          },
        },
        ribaUnpaid: {
          onFilter: (term) => go({ f4: term }), // N33
          onRetry: () => void readRibaUnpaid(),
          onOpen: (row) => router.push(`${prefix}/finance/invoices/${row.invoice.id}`),
          onExport: (ids) => {
            const picked = (ribaUnpaid.value?.items ?? []).filter((row) => ids.includes(row.itemId))
            const header = [p('ribaUnpaid.csv.customer'), p('ribaUnpaid.csv.invoice'), p('ribaUnpaid.csv.instalment'), p('ribaUnpaid.csv.due'), p('ribaUnpaid.csv.back'), ...(can.price ? [p('ribaUnpaid.csv.amount'), p('ribaUnpaid.csv.fee'), p('ribaUnpaid.csv.open')] : [])]
            const rowsOut = picked.map((row) => [row.customer.name, row.invoice.number ?? '', String(row.instalment), row.dueDate, row.settledOn, ...(can.price ? [money(row.amount, row.currency, locale), money(row.unpaidFee, row.currency, locale), money(row.invoiceOpen, row.currency, locale)] : [])])
            downloadText(`riba-unpaid-${romeToday()}.csv`, csvOf(header, rowsOut))
          },
        },
        onRows: (next) => router.replace(`${pathname}${paymentsAddressWith('', { rows: next })}`),
        // N33
        onFilter: (term) => go({ f: term }),
        onRefundFilter: (term) => go({ f2: term }),
        onMore: () => void more(),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onOpen: (id) => router.push(`${prefix}/finance/payments/${id}`),
        onExport: exportRows,
        onDialog: (next) => {
          if (next && !dialog) {
            setRecorded(null)
            setItems({ value: null, problem: null })
            if (!next.customer) void searchCustomers('')
          }
          if (!next) setRecorded(null)
          setDialog(next)
          setDialogProblem(null)
        },
        onSearchCustomers: (q) => void searchCustomers(q),
        onPickCustomer: (customer) => {
          setDialog((current) => (current ? { ...current, customer } : current))
          void readItems(customer)
        },
        onRetryItems: () => dialog?.customer && void readItems(dialog.customer),
        onRecord: (input) => void record(input),
        onDismissNotice: () => setNotice(null),
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
        // N33: "To make now" holds no refund by its state: the bar's state goes.
        onRefundRows: (next) => go({ refunds: next, ...(next === 'open' ? { f2: withoutField(f2, 'state') } : { f2 }) }),
        onRefundMore: () => {
          if (!refundList.cursor || refundRows === 'open') return
          const id = refundsId.current // N33
          void (async () => {
            try {
              const page = await listRefunds(api, { view: 'all', f: f2, cursor: refundList.cursor, limit: REFUND_PAGE })
              if (id !== refundsId.current) return
              setRefundList((current) => ({ items: [...(current.items ?? []), ...page.refunds.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null, cursor: page.nextCursor }))
            } catch (error) {
              setNotice({ tone: 'danger', words: { key: readProblem(error) } })
            }
          })()
        },
        onRetryRefunds: () => {
          void readOpen()
          void readRefunds()
        },
        onOpenRefund: (note) => {
          setRefundProblem(null)
          setRefundDialog({ start: note?.creditNoteId ?? null })
          void readOpen()
        },
        onRecordRefund: (target, draft) => {
          const key = newIdempotencyKey()
          void refundWrite(
            () => recordRefund(api, refundAskOf(target, draft), key),
            (refund) => ({ tone: 'success', words: { key: refund.status === 'PAID' ? 'notice.refundPaid' : 'notice.refundDue', params: { amount: money(refund.amount, refund.currency, locale), customer: refund.party.legalName } } }),
          ).then(dropRefundParam)
        },
        onCloseRefund: () => {
          setRefundDialog(null)
          setRefundProblem(null)
          dropRefundParam()
        },
        onMoveRefund: (refund, move) => {
          setRefundProblem(null)
          setRefundMove({ refund, move })
        },
        onDoMove: (input) => {
          const current = refundMove
          if (!current) return
          const key = newIdempotencyKey()
          const run = current.move === 'paid' ? () => payRefund(api, current.refund, { paidOn: input.paidOn, externalRef: input.reference }, key) : current.move === 'cancel' ? () => cancelRefund(api, current.refund, input.reason, key) : () => voidRefund(api, current.refund, input.reason, key)
          void refundWrite(run, () => ({ tone: 'success', words: { key: `notice.refundMoved.${current.move}` } }))
        },
        onCloseMove: () => {
          setRefundMove(null)
          setRefundProblem(null)
        },
        onExportRefunds: (ids) => {
          const picked = (refundItems ?? []).filter((row) => ids.includes(row.id))
          downloadText(
            `refunds-${romeToday()}.csv`,
            refundsCsv(
              picked,
              can.price,
              {
                header: (column) => d(`refunds.csv.${column}`),
                state: (row) => (row.kind === 'toRefund' ? d('refunds.state.toRefund') : d(`refunds.state.${row.refund.status}`)),
                settles: (row) => {
                  if (row.kind === 'toRefund') return d('refunds.creditNote', { number: row.note.number ?? '—' })
                  const words = settlesWords(row.refund)
                  return d(words.key, words.params)
                },
              },
              locale,
            ),
          )
        },
      }}
    />
  )
}
