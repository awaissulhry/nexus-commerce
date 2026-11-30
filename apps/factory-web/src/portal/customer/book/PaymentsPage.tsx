'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Banknote, Check, Download, Hourglass, Mail, Users } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useToast } from '@nexus/ui/components'
import { GridSelectionActions, SelectionLabel } from '@nexus/ui/grid'
import { isApiError } from '../../../lib/api/errors'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { acceptAgreement, addPayment, exportBook, fetchLinkable, fetchPayments, linkOrder, setSaleAmount, type CustomerRecord, type Linkable, type OrderLink, type PayRow, type PaymentInput, type Payments } from './api'
import { AMOUNT_MAX, BOOK_NS, XLSX_TYPE, customerHref, mailMany, mailsOf, payCounts, payRowOfRecord, paymentsShown, payTotals, parseAmount, type PayFilter } from './model'
import { useBookRead, useBookWrite, useRefusalWords } from './use-book'
import { useBookDay, useBookMoney, useTalkText } from './words'
import { AcceptView } from './view/AcceptView'
import { orderWords } from './view/pay-parts'
import { PaymentsGrid } from './view/PaymentsGrid'
import { PaymentWindow } from './view/PaymentWindow'
import { saveFile } from './view/parts'
import { BookFailed, BookReading } from './view/states'

/** What the Payments page reads: the grid (the server's rows) and the orders no customer has yet ("Link an order…"). */
interface PaymentsRead {
  readonly grid: Payments
  readonly free: readonly Linkable[]
}

/**
 * owr-s3-2 step 2 — Customers › PAYMENTS (design `crm.js` payPage + payModal; walk 31): only for a role that shows prices (the route
 * checks). The band "Payments" with "Your customers"; four KPI cards (To receive · Received · Sold · Customers who owe); the grid; the
 * bulk bar (Remind by e-mail · what is open in the selection · Export); the payment window — after Save the customer's Money tab
 * opens (walk 31) with a toast that says what stays open or what was paid too much. "Your own money. The factory does not see it."
 * The cards, chips and totals are counted from the rows the page holds, so a typed amount moves them at once (the server's rule).
 */
export function PaymentsPage() {
  const t = useT(BOOK_NS)
  const locale = useLocale()
  const frame = usePortalFrame()
  const router = useRouter()
  const { api, prefix } = frame
  const { toast } = useToast()
  const words = useRefusalWords()
  const read = useCallback(async (signal: AbortSignal): Promise<PaymentsRead> => {
    const [grid, free] = await Promise.all([fetchPayments(api, signal), fetchLinkable(api, signal)])
    return { grid, free }
  }, [api])
  const book = useBookRead<PaymentsRead>(api, read, 'payments')
  const { change, reload } = book
  const { save, run, refuse } = useBookWrite(reload)
  const [filter, setFilter] = useState<PayFilter>('ALL')
  const [selected, setSelected] = useState<readonly string[]>([])
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [paying, setPaying] = useState<PayRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [acceptRefused, setAcceptRefused] = useState<string | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])
  // The design's Payments page has no autosave words: a refused typed amount is said in a toast.
  useEffect(() => {
    if (save.kind === 'refused') toast(save.words, 'danger')
  }, [save, toast])

  usePortalBand({ title: t('title.payments'), actions: [{ id: 'customers', label: t('head.customers'), href: `${prefix}/customers`, icon: <Users size={16} aria-hidden /> }] })

  const data = book.state.kind === 'ready' ? book.state.data : null
  const rows = useMemo(() => data?.grid.rows ?? [], [data])
  const free = useMemo(() => data?.free ?? [], [data])
  const mayManage = (data?.grid.may.manage ?? false) && frame.me.permissions.includes('portal.brandCustomers.manage') && !frame.me.preview
  const currency = rows.find((row) => row.orders[0])?.orders[0]?.currency ?? 'EUR'
  const money = useBookMoney(currency)
  const day = useBookDay()
  const talk = useTalkText(money)
  const shown = useMemo(() => paymentsShown(rows, filter), [rows, filter])
  const counts = useMemo(() => payCounts(rows), [rows])
  const totals = useMemo(() => payTotals(rows), [rows])

  /** A write's answer (the whole customer) replaces its row; a linked order leaves "Link an order…"; a move reads the page again. */
  const put = useCallback(
    (record: CustomerRecord) =>
      change((current) => {
        const row = payRowOfRecord(record)
        const linked = new Set(record.orders.map((link) => `${link.recordType}:${link.recordId}`))
        return {
          grid: { ...current.grid, rows: current.grid.rows.map((each) => (each.id === row.id ? row : each)) },
          free: current.free.filter((order) => !linked.has(`${order.recordType}:${order.recordId}`)),
        }
      }),
    [change],
  )

  const onToggle = useCallback(
    (customerId: string) =>
      setShut((current) => {
        const next = new Set(current)
        if (next.has(customerId)) next.delete(customerId)
        else next.add(customerId)
        return next
      }),
    [],
  )
  const onSale = useCallback(
    async (customer: PayRow, link: OrderLink, typed: string): Promise<boolean> => {
      const minor = parseAmount(typed)
      if (minor === undefined) {
        refuse(t('pay.badAmount'))
        return false
      }
      if (minor !== null && minor > AMOUNT_MAX) {
        refuse(t('pay.tooBig', { amount: money(AMOUNT_MAX) }))
        return false
      }
      if ((link.saleAmount ?? null) === minor) return true
      const record = await run(() => setSaleAmount(api, customer.id, link.linkId, link.version, minor))
      if (record) put(record)
      return !!record
    },
    [api, run, refuse, put, money, t],
  )
  const onLink = useCallback(
    (customer: PayRow, order: Linkable) => {
      void run(() => linkOrder(api, customer.id, order)).then((record) => {
        if (!record) return
        toast(t('pay.linked', { order: orderWords(t, order.order), name: customer.name }), 'success') // round 36 (W1-54): linking an order said nothing
        put(record)
      })
    },
    [api, run, put, toast, t],
  )
  const onPay = useCallback((customer: PayRow) => setPaying(customer), [])
  const context = useMemo(
    () => ({ prefix, mayManage, pictures, free, totals, shut, money, day, talk, onToggle, onPay, onSale, onLink }),
    [prefix, mayManage, pictures, free, totals, shut, money, day, talk, onToggle, onPay, onSale, onLink],
  )

  const onSavePayment = async (input: PaymentInput): Promise<string | null> => {
    if (!paying) return null
    try {
      const answer = await addPayment(api, paying.id, input)
      put(answer.customer)
      setPaying(null)
      const after = answer.customer.money
      const over = answer.paidTooMuch ?? after?.over ?? 0
      toast(over > 0 ? t('win.savedOver', { amount: money(over) }) : after && after.open <= 0 ? t('win.savedFull') : t('win.savedOpen', { amount: money(Math.max(0, after?.open ?? 0)) }), 'success')
      router.push(customerHref(prefix, answer.customer.id, 'money')) // walk 31: you are on the customer's Money tab
      return null
    } catch (error) {
      return words(error)
    }
  }

  // ---- the bulk bar: remind by e-mail (those of the selection who owe) · what is open in it · Export ----------------------------
  const picked = rows.filter((row) => selected.includes(row.id))
  const late = picked.filter((row) => (row.money?.open ?? 0) > 0)
  const lateMails = mailsOf(late)
  const openInSelection = late.reduce((sum, row) => sum + (row.money?.open ?? 0), 0)
  const onExport = async () => {
    const bytes = await run(() => exportBook(api, selected, locale === 'it' ? 'it' : 'en'))
    if (!bytes) return
    saveFile(bytes, `${t('title.payments')}.xlsx`, XLSX_TYPE)
    toast(t('pay.exported', { count: selected.length || rows.length }), 'success')
  }
  const bulk =
    selected.length > 0 ? (
      <GridSelectionActions>
        <span className="fw-bk-selcount">{t('grid.selected', { count: selected.length })}</span>
        {lateMails.length > 0 ? (
          <Button asChild size="sm" variant="primary">
            <a href={mailMany(lateMails, t('talk.subjectPay'), t('talk.remindMany'))} target="_blank" rel="noopener noreferrer">
              <Mail size={14} aria-hidden />
              <SelectionLabel>{t('pay.remindSelected', { count: lateMails.length })}</SelectionLabel>
            </a>
          </Button>
        ) : (
          <Button size="sm" heldReason={t('pay.nobodyOwes')}>
            <Mail size={14} aria-hidden />
            <SelectionLabel>{t('pay.nobodyOwes')}</SelectionLabel>
          </Button>
        )}
        {late.length > 0 ? <span className="fw-bk-small is-strong">{t('pay.openInSelection', { amount: money(openInSelection) })}</span> : null}
        {mayManage ? (
          <Button size="sm" onClick={() => void onExport()}>
            <Download size={14} aria-hidden />
            <SelectionLabel>{t('grid.export')}</SelectionLabel>
          </Button>
        ) : null}
      </GridSelectionActions>
    ) : null

  const onAccept = async () => {
    if (book.state.kind !== 'agreement') return
    setBusy(true)
    setAcceptRefused(null)
    try {
      await acceptAgreement(api, book.state.agreement.textVersion)
      toast(t('accept.done'), 'success')
      reload()
    } catch (error) {
      const changed = isApiError(error) && error.kind === 'conflict'
      setAcceptRefused(changed ? t('accept.changed') : words(error))
      if (changed) reload()
    } finally {
      setBusy(false)
    }
  }

  if (book.state.kind === 'agreement')
    return (
      <div className="fw-bk-page">
        <AcceptView agreement={book.state.agreement} company={frame.me.party.name} admins={(frame.access?.admins ?? []).map((admin) => admin.displayName)} busy={busy} refused={acceptRefused} onAccept={() => void onAccept()} />
      </div>
    )

  const kpis = [
    { id: 'toReceive', value: money(totals.owed), label: t('pay.toReceive'), tone: 'red', Icon: Hourglass },
    { id: 'received', value: money(totals.received), label: t('pay.received'), tone: 'emerald', Icon: Check },
    { id: 'sold', value: money(totals.sold), label: t('pay.sold'), tone: 'blue', Icon: Banknote },
    { id: 'owing', value: String(totals.owing), label: t('pay.owing', { count: totals.owing }), tone: 'yellow', Icon: Users },
  ] as const

  return (
    <div className="fw-bk-page">
      {book.state.kind === 'failed' ? (
        <BookFailed onRetry={reload} />
      ) : !data ? (
        <BookReading />
      ) : (
        <>
          <section className="fw-bk-kpis" aria-label={t('pay.tiles')}>
            {kpis.map(({ id, value, label, tone, Icon }) => (
              <div key={id} className={`fw-bk-kpi fw-bk-tone-${tone}`} data-tile={id}>
                <span className="fw-bk-kic" aria-hidden>
                  <Icon size={18} />
                </span>
                <span className="fw-bk-kbody">
                  <span className="fw-bk-kn">{value}</span>
                  <span className="fw-bk-kl">{label}</span>
                </span>
              </div>
            ))}
          </section>
          <PaymentsGrid t={t} shown={shown} all={rows.length} counts={counts} filter={filter} onFilter={setFilter} bulk={bulk} onSelected={setSelected} context={context} />
        </>
      )}
      {paying ? <PaymentWindow customer={rows.find((row) => row.id === paying.id) ?? paying} money={money} onCancel={() => setPaying(null)} onSave={onSavePayment} /> : null}
    </div>
  )
}
