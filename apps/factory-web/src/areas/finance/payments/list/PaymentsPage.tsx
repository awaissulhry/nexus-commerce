'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { getInvoice, listPayments, takePaymentBack, type PaymentRow } from '../../_shared/api'
import { downloadText, useCoalesced, useLive } from '../../_shared/hooks'
import { abilitiesOf, knownName, money, paymentsCsv, paymentsTouched, placedLabel, readProblem, companyToday, writeProblem, type Phrase } from '../../_shared/model'
import { softLocked, takeBackProblem } from '../../money/came-in/model'
import { useCameIn } from '../../money/came-in/use-came-in'
import { TakeBackWindow } from '../../money/came-in/view/TakeBackWindow'
import { MoneyTop } from '../../money/top/MoneyTop'
import { cancelRefund, listRefunds, openRefunds as readOpenRefunds, payRefund, recordRefund, voidRefund, type OpenRefunds, type Refund } from '../refunds/api'
import { openRefundsUnder, refundAbilitiesOf, refundAskOf, refundRowsFrom, refundsCsv, refundsTouched, settlesWords, targetOfNote, type RefundMove, type RefundRow } from '../refunds/model'
import { rowChoices, withoutField } from '../../../../list-frame/filters/model' // N33
import { paymentsAddressOf, paymentsAddressWith, paymentsReads, type PaymentsAddress, type PaymentsListModel } from './list-model'
import { PaymentsListView } from './view/PaymentsListView'
import { getParty } from '../../../parties/_shared/api' // F-CM-204: `?new=1&party=` names the customer
// B-W2b-425: what is not placed, what came back unpaid by Ri.Ba., the Ri.Ba. batch.
import { csvOf, PAY_DEPTH, scoped } from '../riba/depth'
import { RibaBatch } from '../riba/RibaBatch'
import { ribaUnpaidTile, ribaUnpaidUnder, useRibaUnpaid } from '../riba/unpaid/use-riba-unpaid'
import { notPlacedTile } from '../write-off/model'
import { useNotPlaced } from '../write-off/use-not-placed'
import { useUpdates } from '../../../../shell/live/use-updates'

/**
 * `/w/<company>/finance/payments` (SCR-082): reads the payments (50 a page with "Show more"; N33: the filter bar `?f=`, the
 * older `?rows=received|voided` read into it),
 * keeps them live (a payment recorded, placed or taken back: rows wait behind "N updates · Show"). Money that came in has its one window
 * (money/came-in); a payment is taken back whole, with why. `?new=1` (`&invoice=`, `&party=`) opens the window with what it names.
 */
export function PaymentsPage() {
  return (
    <WithMessages namespaces={['finance', 'finance-money', 'finance-daily', PAY_DEPTH, 'lists']}>
      <PaymentsContainer />
    </WithMessages>
  )
}

const REFUND_PAGE = 50

function PaymentsContainer() {
  const t = useT('finance')
  const m = useT('finance-money')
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
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<PaymentsListModel['notice']>(null)
  const [busy, setBusy] = useState(false)
  const [back, setBack] = useState<{ row: PaymentRow; lock: boolean; problem: string | null } | null>(null)
  const readId = useRef(0)
  // B-W2a-80: refunds — the tile, the rows view (`?rows=refunds&refunds=all`, N33: its bar `f2`), the dialogs.
  const refundCan = useMemo(() => refundAbilitiesOf(session.permissions), [session.permissions])
  const refundStart = params?.get('refund') ?? null
  const [openRefunds, setOpenRefunds] = useState<OpenRefunds | null>(null)
  const [openProblem, setOpenProblem] = useState<string | null>(null)
  const [refundList, setRefundList] = useState<{ items: Refund[] | null; more: boolean; problem: string | null; cursor: string | null }>({ items: null, more: false, problem: null, cursor: null })
  const [refundDialog, setRefundDialog] = useState<{ start: string | null } | null>(refundStart ? { start: refundStart } : null)
  const [refundMove, setRefundMove] = useState<{ refund: Refund; move: RefundMove } | null>(null)
  const [refundProblem, setRefundProblem] = useState<Phrase | null>(null)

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
  const load = useCallback(async () => {
    const id = ++readId.current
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
  }, [api, rows, f, reads])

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

  const rereadRefunds = useCoalesced(() => {
    void readOpen()
    void readRefunds()
  }, 800)
  const live = useLive(
    (change) => {
      if (refundsTouched(change)) rereadRefunds()
      // B-W2b-425 (design page.live "finance.bank.matched → New payments"): a bank line accepted records a payment.
      if (change.type === 'bank_match.accepted') news(change)
      if (paymentsTouched(change) && change.type.startsWith('payment.')) news(change)
    },
    () => void load(),
  )

  // `?new=1` (`&invoice=`, `&party=`): "Money came in" opens with what the address names; its close takes them out of the address.
  const cameIn = useCameIn({
    onBooked: () => load(),
    onClose: () => {
      if (params?.get('new')) router.replace(pathname, { scroll: false })
    },
  })
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || params?.get('new') !== '1' || !can.recordPayments) return
    opened.current = true
    const invoiceId = params.get('invoice')
    const partyId = invoiceId ? null : params.get('party')
    void (async () => {
      try {
        if (invoiceId) {
          const invoice = await getInvoice(api, invoiceId)
          return cameIn.open({ customer: { id: invoice.buyerPartyId, name: knownName(invoice.party), companyId: invoice.companyId }, invoiceId })
        }
        if (partyId && companyId) {
          const party = await getParty(api, partyId)
          return cameIn.open({ customer: { id: party.id, name: knownName(party), companyId } })
        }
      } catch {
        // What the address names cannot be read: the window opens without it.
      }
      cameIn.open()
    })()
  }, [params, can.recordPayments, api, companyId])

  const takeBack = async (reason: string, lockReason: string) => {
    if (!back || busy) return
    setBusy(true)
    try {
      await takePaymentBack(api, back.row.id, { reason, ...(lockReason ? { periodLockOverride: { reason: lockReason } } : {}) })
      setBack(null)
      setNotice({ tone: 'success', words: { key: 'finance-money:back.done' } })
      void load()
    } catch (error) {
      if (softLocked(error) && !lockReason) setBack({ ...back, lock: true, problem: null })
      else setBack({ ...back, problem: m(takeBackProblem(error) ?? 'back.no.other') })
    } finally {
      setBusy(false)
    }
  }

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (list.items ?? []).filter((row) => ids.includes(row.id))
      downloadText(
        `payments-${companyToday()}.csv`,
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
  const openUnder = openRefundsUnder(openRefunds, withoutField(f2, 'state'), companyToday())
  const refundItems: RefundRow[] | null = refundRowsFrom(refundRows, openUnder, refundList.items)
  const refunds: PaymentsListModel['refunds'] =
    rows === 'refunds'
      ? { prefix, can: refundCan, rows: refundRows, filter: f2, ...(refundRows === 'open' ? { customers: rowChoices(refundRowsFrom('open', openRefunds, null), (row) => (row.kind === 'refund' ? { value: row.refund.partyId, label: knownName(row.refund.party) } : { value: row.note.partyId, label: knownName(row.note.party) })) } : {}), items: refundItems, problem: refundRows === 'open' ? openProblem : refundList.problem, more: refundRows === 'open' ? false : refundList.more }
      : null

  // B-W2b-425: the tiles and rows of what is not placed and what came back unpaid; the Ri.Ba. batch (`?riba=new|<batch id>`).
  const held = new Set(session.permissions)
  const { notPlaced, readNotPlaced, moreNotPlaced } = useNotPlaced(api, companyId, can.viewPayments, f3)
  const { ribaUnpaid, readRibaUnpaid } = useRibaUnpaid(api, companyId, held.has('receivables.view'))
  const ribaUnder = ribaUnpaidUnder(ribaUnpaid.value, f4, companyToday()) // N33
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
    today: companyToday(),
    companyId,
    rows,
    filter: f,
    list,
    asOf,
    live,
    updates,
    notice,
    refundCan,
    openRefunds: openUnder,
    refunds,
    refundDialog: refundDialog ? { targets: refundTargets, targetsProblem: openProblem, start: refundDialog.start, can: refundCan, today: companyToday(), busy, problem: refundProblem } : null,
    refundMove: refundMove ? { ...refundMove, busy, problem: refundProblem } : null,
    notPlaced: { prefix, price: can.price, filter: f3, items: notPlaced.items, more: notPlaced.more, problem: notPlaced.problem, tile: notPlacedTile(notPlaced.answer) },
    ribaUnpaid: { prefix, price: can.price, filter: f4, customers: rowChoices(ribaUnpaid.value?.items, (row) => ({ value: row.customer.id, label: row.customer.name })), items: ribaUnder?.items ?? null, problem: ribaUnpaid.problem, tile: ribaUnpaidTile(ribaUnder) },
    ribaHeld,
    closeMonth: held.has('accounting.lock'),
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
      top={<MoneyTop tab="in" />}
      windows={
        <>
          {cameIn.element}
          {back && (
            <TakeBackWindow
              key={back.row.id}
              kind="customer"
              title={m('back.title', { amount: money(back.row.amount, back.row.currency, locale), customer: back.row.partyName })}
              what={[
                back.row.placedOn.length === 0
                  ? m('back.what.none')
                  : m('back.what.open', {
                      count: back.row.placedOn.length,
                      list: back.row.placedOn
                        .map((entry) => {
                          const label = placedLabel(entry)
                          return t(label.key, label.params)
                        })
                        .join(', '),
                    }),
                m('back.what.out'),
              ]}
              lock={back.lock}
              busy={busy}
              problem={back.problem}
              onGo={(reason, lockReason) => void takeBack(reason, lockReason)}
              onClose={() => setBack(null)}
            />
          )}
        </>
      }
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
            const rowsOut = picked.map((row) => [row.receivedOn, knownName(row.party), row.externalRef, ...(can.price ? [money(row.amount, row.currency, locale), money(row.unplacedAmount, row.currency, locale)] : []), String(row.waitingDays), String(row.openItems), row.writeOffWithinTolerance ? p('notPlaced.csv.yes') : p('notPlaced.csv.no')])
            downloadText(`not-placed-${companyToday()}.csv`, csvOf(header, rowsOut))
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
            downloadText(`riba-unpaid-${companyToday()}.csv`, csvOf(header, rowsOut))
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
        onCameIn: () => cameIn.open(),
        onTakeBack: (row) => setBack({ row, lock: false, problem: null }),
        onDismissNotice: () => setNotice(null),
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
            (refund) => ({ tone: 'success', words: { key: refund.status === 'PAID' ? 'notice.refundPaid' : 'notice.refundDue', params: { amount: money(refund.amount, refund.currency, locale), customer: knownName(refund.party) } } }),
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
            `refunds-${companyToday()}.csv`,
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
