'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Lock, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { EmptyState, Tabs, useToast, type TabItem } from '@nexus/ui/components'
import { isApiError } from '../../../lib/api/errors'
import { formatDayTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { TabLink } from '../../../lib/tab-link/TabLink'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import {
  acceptAgreement,
  addAddress,
  addContact,
  addLink,
  addPayment,
  bringBack,
  changePayment,
  deleteCustomers,
  deliverDirectly,
  eraseCustomer,
  fetchCustomer,
  linkOrder,
  patchAddress,
  patchContact,
  patchLink,
  setSaleAmount,
  takeOutPayment,
  type BookCustomer,
  type CustomerOrder,
  type OneCustomer,
  type OrderRef,
  type Payment,
  type PaymentInput,
} from './api'
import { AMOUNT_MAX, BOOK_NS, customerHref, deliveryAddress, mainContact, parseAmount, payStateOf } from './model'
import { useBookRead, useBookWrite, useRefusalWords } from './use-book'
import { useBookDay, useBookMoney, useTalkText, type TalkKind } from './words'
import { AcceptView } from './view/AcceptView'
import { focusCell } from './view/BookInput'
import { CustomerBody, type CustomerTab, type PartKind, type PartPatch } from './view/CustomerBody'
import { DeleteWindow } from './view/DeleteWindow'
import { CustomerPicture, LockLine, PayFlagView, TalkLinks, talkLabelsOf } from './view/parts'
import { PayOffWindow } from './view/PayOffWindow'
import { PaymentWindow } from './view/PaymentWindow'
import { BookFailed, BookReading } from './view/states'

/** The page's read: the customer with its history and the free orders; null: not in this brand's book (another brand's, or deleted). */
type CustomerRead = OneCustomer | null


/** The tab of the address (`?tab=`); Money only for a role that shows prices. */
export function customerTabOf(raw: string | null, money: boolean): CustomerTab {
  if (raw === 'work' || raw === 'people') return raw
  if (raw === 'money' && money) return 'money'
  return 'overview'
}

/**
 * owr-s3-3 — ONE of the brand's own customers (design rec.js ccBand + ccBody, R33 a; walks 30, 31, 32, 41): the band (back "Your
 * customers", the name, the money flag "Part paid · € 950 open", Payment received… and the ONE main button New order), the four tabs
 * Overview · Work · Money · People & addresses, the foot (Delete the customer… / Bring back from the archive) and the windows (payment,
 * take a payment out, delete). The art. 28 gate first. Every typed cell is ONE write whose answer (the whole customer) redraws the page.
 */
export function CustomerPage({ customerId, money }: { customerId: string; money: boolean }) {
  const t = useT(BOOK_NS)
  const locale = useLocale()
  const frame = usePortalFrame()
  const router = useRouter()
  const search = useSearchParams()
  const { api, prefix } = frame
  const { toast } = useToast()
  const words = useRefusalWords()
  const tab = customerTabOf(search.get('tab'), money)
  const read = useCallback(
    (signal: AbortSignal): Promise<CustomerRead> =>
      fetchCustomer(api, customerId, signal).catch((error: unknown) => {
        if (isApiError(error) && error.kind === 'not_found') return null
        throw error
      }),
    [api, customerId],
  )
  const book = useBookRead<CustomerRead>(api, read, customerId)
  const { change, reload } = book
  const { save, run, refuse } = useBookWrite(reload)
  const [paying, setPaying] = useState<{ readonly payment: Payment | null } | null>(null)
  const [takingOut, setTakingOut] = useState<Payment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [acceptRefused, setAcceptRefused] = useState<string | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])
  // The design's customer page has no autosave words: a refused typed cell is said in a toast.
  useEffect(() => {
    if (save.kind === 'refused') toast(save.words, 'danger')
  }, [save, toast])

  const ready = book.state.kind === 'ready'
  const data = book.state.kind === 'ready' ? book.state.data : null
  const record = data?.customer ?? null
  const mayManage = (data?.may.manage ?? false) && frame.me.permissions.includes('portal.brandCustomers.manage') && !frame.me.preview
  const seesMoney = money && record?.money !== undefined
  const currency = data?.currency ?? 'EUR'
  const moneyWords = useBookMoney(currency)
  const day = useBookDay()
  const talkText = useTalkText(moneyWords)
  const talk = useCallback((kind: TalkKind) => (record ? talkText(record, kind) : ''), [record, talkText])
  // owr-s3-8 (look C-11; design fmtT "26/11 07:30"): What changed names the day and the time, no year
  const at = useCallback((iso: string) => formatDayTime(iso, { locale }), [locale])

  /** A write's answer redraws the page; an order now linked leaves "Link an order…". */
  const put = useCallback(
    (next: BookCustomer) =>
      change((current) => {
        if (!current) return current
        const linked = new Set(next.orders.map((link) => `${link.order.recordType}:${link.order.recordId}`))
        return { ...current, customer: next, free: current.free.filter((order) => !linked.has(`${order.recordType}:${order.recordId}`)) }
      }),
    [change],
  )

  // ---- the band ---------------------------------------------------------------------------------------------------------------
  // owr-s3-8b (look C-11, C-12, C-14, C-17, C-18, C-20; design rec.js ccBand): the band's face slot (PortalBand.face) carries the
  // letters picture 34, "Rider · Milano" (the kind · the delivery address's city), the money flag in its own tone with its icon
  // ("Part paid · € 950 open", the emerald "Paid in full"; only with prices), the "Archive" flag, and the three talk links before the
  // buttons. The shell's status pill stays empty: the DS pill has no emerald and no icon.
  const m = seesMoney ? record?.money : undefined
  const open = (m?.open ?? 0) > 0
  const back = { href: `${prefix}/customers`, label: t('page.back') }
  const city = record ? (deliveryAddress(record)?.city ?? '').trim() : ''
  // owr-s3-8c (look C-11 …): the shell draws the band outside the book's words, so every word of the face is worded here
  const state = payStateOf(m)
  const contact = record ? mainContact(record) : null
  usePortalBand(
    record
      ? {
          title: record.name,
          back,
          face: {
            badge: <CustomerPicture customer={record} px={34} />,
            meta: (
              <>
                <span className="fw-book-bandref">{[t(`kind.${record.kind}`), city].filter(Boolean).join(' · ')}</span>
                {m ? <PayFlagView state={state} words={t(`state.${state}`)} tail={open ? t('page.openTail', { amount: moneyWords(m.open) }) : null} /> : null}
                {record.archivedAt ? <span className="fw-book-flag fw-book-tone-slate">{t('page.archive')}</span> : null}
              </>
            ),
            lead: <TalkLinks person={contact} text="" subject="" labels={talkLabelsOf(t, record, contact)} />,
            ...(record.detailsHidden ? { lead: null } : {}), // N22 (session 6): the phone and the e-mail are hidden from this reader: no talk links
          },
          actions: [
            ...(m && open && mayManage ? [{ id: 'paid', label: t('page.received'), icon: <Plus size={16} aria-hidden />, onClick: () => setPaying({ payment: null }) }] : []),
            // round 36 (walk 41): "New order" is always the ONE main button of this page (none in the archive).
            ...(record.archivedAt ? [] : [{ id: 'new-order', label: t('page.newOrder'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: <Plus size={16} aria-hidden />, href: `${prefix}/orders/new?forCustomer=${encodeURIComponent(record.id)}` }]),
          ],
        }
      : { title: t('title.customers'), back },
  )

  // ---- the acts ---------------------------------------------------------------------------------------------------------------
  const onLink = (order: OrderRef) => {
    if (!record) return
    void run(() => linkOrder(api, record.id, order)).then((answer) => answer && put(answer.customer))
  }
  const onSale = async (link: CustomerOrder, typed: string): Promise<boolean> => {
    if (!record) return false
    const minor = parseAmount(typed)
    if (minor === undefined) {
      refuse(t('pay.badAmount'))
      return false
    }
    if (minor !== null && minor > AMOUNT_MAX) {
      refuse(t('pay.tooBig', { amount: moneyWords(AMOUNT_MAX) }))
      return false
    }
    if ((link.saleAmount ?? null) === minor) return true
    const next = await run(() => setSaleAmount(api, link.id, link.version, minor))
    if (next) put(next)
    return !!next
  }
  const onDeliver = (link: CustomerOrder) => {
    if (!record) return
    const on = link.deliverTo === null
    void run(() => deliverDirectly(api, link.id, on)).then((next) => {
      if (!next) return
      put(next)
      toast(on ? t('work.directOn') : t('work.directOff'), 'success')
    })
  }
  const onAddPart = (part: PartKind) => {
    if (!record) return
    const before = new Set((part === 'contacts' ? record.contacts : part === 'addresses' ? record.addresses : record.links).map((each) => each.id))
    // the server names a new address itself: "Main" (the delivery address) when it is the first, else "Delivery"
    void run(() => (part === 'contacts' ? addContact(api, record.id) : part === 'addresses' ? addAddress(api, record.id) : addLink(api, record.id))).then((next) => {
      if (!next) return
      put(next)
      const added = (part === 'contacts' ? next.contacts : part === 'addresses' ? next.addresses : next.links).find((each) => !before.has(each.id))
      if (added) focusCell(`${added.id}|${part === 'addresses' ? 'lines' : part === 'links' ? 'label' : 'name'}`)
    })
  }
  const onPatchPart = async (part: PartKind, partId: string, version: number, patch: PartPatch): Promise<boolean> => {
    const next = await run(() => (part === 'contacts' ? patchContact(api, partId, version, patch) : part === 'addresses' ? patchAddress(api, partId, version, patch) : patchLink(api, partId, version, patch)))
    if (next) put(next)
    return !!next
  }
  const onSavePayment = async (input: PaymentInput): Promise<string | null> => {
    if (!record || !paying) return null
    try {
      const edit = paying.payment
      const next = edit
        ? await changePayment(api, edit.id, edit.version, { amount: 'minor' in input.amount ? input.amount.minor : input.amount.open, paidOn: input.paidOn, method: input.method, note: input.note })
        : await addPayment(api, record.id, input)
      put(next)
      setPaying(null)
      const after = next.money
      const over = after?.over ?? 0
      toast(over > 0 ? t('win.savedOver', { amount: moneyWords(over) }) : after && after.open <= 0 ? t('win.savedFull') : t('win.savedOpen', { amount: moneyWords(Math.max(0, after?.open ?? 0)) }), 'success')
      if (tab !== 'money') router.replace(customerHref(prefix, record.id, 'money')) // walk 31: the payment shows on the Money tab
      return null
    } catch (error) {
      return words(error)
    }
  }
  const onTakeOut = async (): Promise<string | null> => {
    if (!record || !takingOut) return null
    try {
      put(await takeOutPayment(api, takingOut.id, takingOut.version))
      setTakingOut(null)
      toast(t('off.done'), 'success')
      return null
    } catch (error) {
      return words(error)
    }
  }
  const onDelete = async () => {
    if (!record) return
    setBusy(true)
    try {
      const answer = await deleteCustomers(api, [record.id])
      setDeleting(false)
      if (answer.deleted > 0) {
        toast(t('bin.doneGone'), 'success')
        router.push(`${prefix}/customers`)
      } else {
        toast(t('bin.doneArch'), 'success')
        reload()
      }
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusy(false)
    }
  }
  /** GDPR art. 17 (lead 68): the orders stay; the name, contacts and addresses go. The server says what it kept, in the person's words. */
  const onErase = async () => {
    if (!record) return
    setBusy(true)
    try {
      const answer = await eraseCustomer(api, record.id, record.version)
      setDeleting(false)
      toast(answer.words ? answer.words[locale === 'it' ? 'it' : 'en'] : t('bin.doneErased'), 'success')
      reload()
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusy(false)
    }
  }
  const onBack = () => {
    if (!record) return
    void run(() => bringBack(api, record.id, record.version)).then((next) => {
      if (!next) return
      put(next)
      toast(t('grid.back'), 'success')
    })
  }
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

  // ---- the page ---------------------------------------------------------------------------------------------------------------
  if (book.state.kind === 'agreement')
    return (
      <div className="fw-book-page">
        <AcceptView agreement={book.state.agreement} company={frame.me.party.name} admins={(frame.access?.admins ?? []).map((admin) => admin.displayName)} busy={busy} refused={acceptRefused} onAccept={() => void onAccept()} />
      </div>
    )
  if (book.state.kind === 'failed') return <div className="fw-book-page"><BookFailed onRetry={reload} /></div>
  if (!ready) return <div className="fw-book-page"><BookReading /></div>
  if (!record)
    return (
      <div className="fw-book-page">
        <EmptyState
          icon={<Lock size={22} aria-hidden />}
          title={t('page.missing')}
          action={
            <Button asChild size="sm">
              <Link href={back.href}>{back.label}</Link>
            </Button>
          }
        />
      </div>
    )

  const tabs: TabItem[] = [
    { id: 'overview', label: m && open ? <span className="fw-book-tabdot">{t('page.tab.overview')}<i aria-label={t('page.moneyOpen')} /></span> : t('page.tab.overview'), href: customerHref(prefix, record.id, 'overview') },
    // owr-s3-8 (look C-20; design ccTabsOf): Work shows its count, 0 too; Money shows none at 0
    { id: 'work', label: t('page.tab.work'), count: record.orders.length, href: customerHref(prefix, record.id, 'work') },
    ...(seesMoney ? [{ id: 'money', label: t('page.tab.money'), count: record.payments?.length || null, href: customerHref(prefix, record.id, 'money') }] : []),
    { id: 'people', label: t('page.tab.people'), count: record.contacts.length, href: customerHref(prefix, record.id, 'people') },
  ]
  const editing = paying?.payment ?? null

  return (
    <div className="fw-book-page fw-book-rec">
      <div className="fw-book-tabs">
        <Tabs ariaLabel={t('page.tabs')} tabs={tabs} active={tab} size="lg" overflow="scroll" linkAs={TabLink} />
      </div>
      <CustomerBody
        model={{ t, tab, record, history: data?.history ?? [], free: data?.free ?? [], prefix, money: seesMoney, mayManage, pictures, words: { money: moneyWords, day, at, talk } }}
        actions={{ onLink, onSale, onDeliver, onPay: () => setPaying({ payment: null }), onChangePayment: (payment) => setPaying({ payment }), onTakeOut: setTakingOut, onAddPart, onPatchPart }}
      />
      <div className="fw-book-recfoot">
        {mayManage ? (
          record.archivedAt ? (
            <Button onClick={onBack}>
              <RotateCcw size={16} aria-hidden />
              {t('page.bringBack')}
            </Button>
          ) : (
            // owr-s3-8 (look C-11): the design's `btn ghost` has no frame (the DS `link` button)
            <Button variant="link" onClick={() => setDeleting(true)}>
              <Trash2 size={16} aria-hidden />
              {t('page.delete')}
            </Button>
          )
        ) : null}
        <LockLine>{t('page.foot')}</LockLine>
      </div>
      {paying && seesMoney ? <PaymentWindow customer={record} payment={editing} money={moneyWords} onCancel={() => setPaying(null)} onSave={onSavePayment} /> : null}
      {takingOut ? <PayOffWindow name={record.name} payment={takingOut} money={record.money} words={{ money: moneyWords, day, method: t(`method.${takingOut.method}`) }} onCancel={() => setTakingOut(null)} onTakeOut={onTakeOut} /> : null}
      {deleting ? <DeleteWindow customers={[record]} busy={busy} onCancel={() => setDeleting(false)} onDelete={() => void onDelete()} onErase={() => void onErase()} /> : null}
    </div>
  )
}
