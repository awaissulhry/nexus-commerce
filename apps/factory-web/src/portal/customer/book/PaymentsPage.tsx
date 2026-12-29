'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Banknote, Check, Download, Hourglass, Mail, Users } from 'lucide-react'
import { PORTAL_PAYMENTS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { Button } from '@nexus/ui/primitives'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { useListFilterHost } from '../../../list-frame/filters/host'
import { ListFilterBar, useNoRows } from '../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../list-frame/filters/model'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { acceptAgreement, addPayment, exportBook, linkOrder, setSaleAmount, type BookCustomer, type CustomerOrder, type OrderRef, type PaymentInput } from './api'
import { AMOUNT_MAX, BOOK_NS, PAYMENTS_BAR, XLSX_TYPE, customerHref, mailMany, mailsOf, parseAmount, payChipCounts, paymentsAddressOf, paymentsQueryOf, payStateWordKey, payTotalsOf, sentTerm, type PayFilter, type PaymentsAddress } from './model'
import { useBook, useBookWrite, useRefusalWords } from './use-book'
import { useBookDay, useBookMoney, useTalkText } from './words'
import { AcceptView } from './view/AcceptView'
import { orderWords } from './view/pay-parts'
import { PaymentsGrid } from './view/PaymentsGrid'
import { PaymentWindow } from './view/PaymentWindow'
import { saveFile } from './view/parts'
import { BookFailed, BookReading } from './view/states'

/**
 * owr-s3-2 step 2 — Customers › PAYMENTS (design `crm.js` payPage + payModal; walk 31): only for a role that shows prices (the route
 * checks). The band "Payments" with "Your customers"; four KPI cards (To receive · Received · Sold · Customers who owe); the grid; the
 * bulk bar (Remind by e-mail · what is open in the selection · Export); the payment window — after Save the customer's Money tab
 * opens (walk 31) with a toast that says what stays open or what was paid too much. "Your own money. The factory does not see it."
 * N33 F2 (next round PR-9): ONE filter — the bar above the tiles, its `pay` IS the paid chips; it and the chip live in the address
 * (`?pay=&f=`) and the server keeps the rows (`?f2=`) and counts the chips, the tiles and the Totals row (the bar without the paid state);
 * Export sends the same term (the file = the screen's rows).
 */
export function PaymentsPage() {
  const t = useT(BOOK_NS)
  const locale = useLocale()
  const frame = usePortalFrame()
  const router = useRouter()
  const { api, prefix } = frame
  const { toast } = useToast()
  const words = useRefusalWords()
  // N33 F2: the paid chip and the bar live in the address: a link, Back and a reload keep them.
  const pathname = usePathname()
  const params = useSearchParams()
  const address = useMemo(() => paymentsAddressOf(params), [params])
  const addressRef = useRef(address)
  addressRef.current = address
  const go = useCallback((next: Partial<PaymentsAddress>) => router.replace(`${pathname}${paymentsQueryOf({ ...addressRef.current, ...next })}`, { scroll: false }), [pathname, router])
  const host = useListFilterHost()
  const term = PAYMENTS_BAR.term(address)
  // A link's term this person cannot use is not sent: the page says so in place of the rows.
  const sent = sentTerm(PORTAL_PAYMENTS_FILTERS, term, host ? (permission) => host.can(permission) : null)
  const book = useBook(api, false, { f2: sent })
  const mayManage = frame.me.permissions.includes('portal.brandCustomers.manage') && !frame.me.preview && (book.state.kind !== 'ready' || book.state.book.may.manage)
  const { put, reload } = book
  const { save, run, refuse } = useBookWrite(reload)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [paying, setPaying] = useState<BookCustomer | null>(null)
  const [busy, setBusy] = useState(false)
  const [acceptRefused, setAcceptRefused] = useState<string | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])
  // The design's Payments page has no autosave words: a refused typed amount is said in a toast.
  useEffect(() => {
    if (save.kind === 'refused') toast(save.words, 'danger')
  }, [save, toast])

  usePortalBand({ title: t('title.payments'), actions: [{ id: 'customers', label: t('head.customers'), href: `${prefix}/customers`, icon: <Users size={16} aria-hidden /> }] })

  const ready = book.state.kind === 'ready' ? book.state.book : null
  const customers = ready?.customers ?? []
  const currency = ready?.currency ?? 'EUR'
  const money = useBookMoney(currency)
  const day = useBookDay()
  const talk = useTalkText(money)
  // N33 F2: the rows the server kept; the chips, the tiles and the Totals row count what it says (none without the price grain).
  const pay = ready?.counts.pay
  const counts = useMemo(() => payChipCounts(pay), [pay])
  const totals = useMemo(() => payTotalsOf(pay), [pay])
  const onChip = useCallback((next: PayFilter) => go(PAYMENTS_BAR.view(addressRef.current, next)), [go])
  const bar = listFilter(PORTAL_PAYMENTS_FILTERS, {
    term,
    onTerm: (next) => go(PAYMENTS_BAR.change(addressRef.current, next)),
    words: { pay: (state) => t(payStateWordKey(state)) },
    labels: { pay: t('bar.pay'), endCustomer: t('bar.endCustomer') },
  })
  const noRows = useNoRows(bar, ready ? customers.length : undefined)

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
    async (_customer: BookCustomer, link: CustomerOrder, typed: string): Promise<boolean> => {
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
      const answer = await run(() => setSaleAmount(api, link.id, link.version, minor))
      if (answer) {
        put(answer)
        reload() // N33 F2: the tiles, the Totals row and the chips count on the server, and the bar may no longer keep it
      }
      return !!answer
    },
    [api, run, refuse, put, reload, money, t],
  )
  const onLink = useCallback(
    (customer: BookCustomer, order: OrderRef) => {
      void run(() => linkOrder(api, customer.id, order)).then((answer) => {
        if (!answer) return
        toast(t('pay.linked', { order: orderWords(t, order), name: customer.name }), 'success') // round 36 (W1-54): linking an order said nothing
        if (!answer.movedFrom) put(answer.customer)
        reload() // N33 F2: the money moved: the server counts again
      })
    },
    [api, run, put, reload, toast, t],
  )
  const onPay = useCallback((customer: BookCustomer) => setPaying(customer), [])
  const context = useMemo(
    () => ({ prefix, mayManage, pictures, free: ready?.free ?? [], totals, shut, money, day, talk, onToggle, onPay, onSale, onLink }),
    [prefix, mayManage, pictures, ready?.free, totals, shut, money, day, talk, onToggle, onPay, onSale, onLink],
  )

  const onSavePayment = async (input: PaymentInput): Promise<string | null> => {
    if (!paying) return null
    try {
      const answer = await addPayment(api, paying.id, input)
      put(answer)
      setPaying(null)
      const after = answer.money
      toast(after && after.over > 0 ? t('win.savedOver', { amount: money(after.over) }) : after && after.open <= 0 ? t('win.savedFull') : t('win.savedOpen', { amount: money(Math.max(0, after?.open ?? 0)) }), 'success')
      router.push(customerHref(prefix, answer.id, 'money')) // walk 31: you are on the customer's Money tab
      return null
    } catch (error) {
      return words(error)
    }
  }

  // ---- the bulk bar: remind by e-mail (those of the selection who owe) · what is open in it · Export ----------------------------
  const picked = customers.filter((customer) => selected.includes(customer.id))
  const late = picked.filter((customer) => (customer.money?.open ?? 0) > 0)
  const lateMails = mailsOf(late)
  const openInSelection = late.reduce((sum, customer) => sum + (customer.money?.open ?? 0), 0)
  const onExport = async () => {
    const bytes = await run(() => exportBook(api, selected, true, locale === 'it' ? 'it' : 'en', { f2: sent }))
    if (!bytes) return
    saveFile(bytes, `${t('title.payments')}.xlsx`, XLSX_TYPE)
    toast(t('pay.exported', { count: selected.length || customers.length }), 'success')
  }
  // owr-s3-8 (look C-5): the actions only — the grid draws them in the band under its bar, with "n selected" and Clear (design bulkBar)
  const bulk =
    selected.length > 0 ? (
      <>
        {lateMails.length > 0 ? (
          <Button asChild size="sm" variant="primary">
            <a href={mailMany(lateMails, t('talk.subjectPay'), t('talk.remindMany'))} target="_blank" rel="noopener noreferrer">
              <Mail size={14} aria-hidden />
              {t('pay.remindSelected', { count: lateMails.length })}
            </a>
          </Button>
        ) : (
          <Button size="sm" heldReason={t('pay.nobodyOwes')}>
            <Mail size={14} aria-hidden />
            {t('pay.nobodyOwes')}
          </Button>
        )}
        {late.length > 0 ? <span className="fw-book-small is-strong">{t('pay.openInSelection', { amount: money(openInSelection) })}</span> : null}
        <Button size="sm" onClick={() => void onExport()}>
          <Download size={14} aria-hidden />
          {t('grid.export')}
        </Button>
      </>
    ) : null

  const onAccept = async () => {
    if (book.state.kind !== 'agreement') return
    setBusy(true)
    setAcceptRefused(null)
    try {
      await acceptAgreement(api, book.state.agreement.textVersion)
      toast(t('accept.done'), 'success')
      book.accepted()
    } catch (error) {
      setAcceptRefused(words(error))
    } finally {
      setBusy(false)
    }
  }

  if (book.state.kind === 'agreement')
    return (
      <div className="fw-book-page">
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
    <div className="fw-book-page">
      <ListFilterBar filter={bar} />
      {book.state.kind === 'failed' ? (
        <BookFailed onRetry={book.reload} />
      ) : book.state.kind === 'loading' ? (
        <BookReading />
      ) : noRows.refused ? (
        noRows.instead
      ) : (
        <>
          <section className="fw-book-kpis" aria-label={t('pay.tiles')}>
            {kpis.map(({ id, value, label, tone, Icon }) => (
              <div key={id} className={`fw-book-kpi fw-book-tone-${tone}`} data-tile={id}>
                <span className="fw-book-kic" aria-hidden>
                  <Icon size={18} />
                </span>
                <span className="fw-book-kbody">
                  <span className="fw-book-kn" style={{ '--fw-bk-chars': value.length } as CSSProperties}>
                    {value}
                  </span>
                  <span className="fw-book-kl">{label}</span>
                </span>
              </div>
            ))}
          </section>
          <PaymentsGrid t={t} shown={customers} all={counts.ALL} counts={counts} filter={address.pay} onFilter={onChip} bulk={bulk} selectedCount={selected.length} onSelected={setSelected} context={context} />
          {noRows.instead}
        </>
      )}
      {paying ? <PaymentWindow customer={customers.find((customer) => customer.id === paying.id) ?? paying} money={money} onCancel={() => setPaying(null)} onSave={onSavePayment} /> : null}
    </div>
  )
}
