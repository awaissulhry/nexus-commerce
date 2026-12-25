'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Download, Mail, Trash2, Wallet } from 'lucide-react'
import { PORTAL_CUSTOMERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { Button, Select } from '@nexus/ui/primitives'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { useListFilterHost } from '../../../list-frame/filters/host'
import { ListFilterBar, useNoRows } from '../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../list-frame/filters/model'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { acceptAgreement, addContact, bringBack, deleteCustomers, exportBook, newCustomer, patchContact, patchCustomer, setKind, BOOK_KINDS, NO_COUNTS, type BookCustomer, type BookKind } from './api'
import { BOOK_NS, CUSTOMERS_BAR, XLSX_TYPE, customersAddressOf, customersQueryOf, customersShown, kindChipCounts, mailMany, mailsOf, mainContact, ordersLinked, sentTerm, type CustomersAddress, type KindFilter } from './model'
import { useBook, useBookWrite, useRefusalWords } from './use-book'
import { BookFailed, BookReading } from './view/states'
import { AcceptView } from './view/AcceptView'
import { focusCell } from './view/BookInput'
import { CustomersGrid, type CustomerCell } from './view/CustomersGrid'
import { DeleteWindow } from './view/DeleteWindow'
import { OwnNote, SaveWords, saveFile } from './view/parts'

/**
 * owr-s3-2 step 1 — Customers › YOUR CUSTOMERS (design `crm.js` custPage; walks 30, 41): the band "Your customers" with "Payments" (only
 * with prices), the lock note, the grid (or one block per customer on a phone), the bulk bar (E-mail the selected · Set the kind… ·
 * Export · Delete…) and the Delete window. The art. 28 gate first. Every typed cell is ONE write; its answer (the whole customer)
 * replaces the row. Nothing here is sent anywhere: the talk links open the brand's own apps.
 * N33 F2 (next round PR-9): ONE filter — the bar above the grid, its `kind` IS the kind chips; it and the chip live in the address
 * (`?kind=&f=`) and the server keeps the rows (`?f=`) and counts the chips; Export sends the same term (the file = the screen's rows).
 */
export function CustomersPage({ money }: { money: boolean }) {
  const t = useT(BOOK_NS)
  const locale = useLocale()
  const frame = usePortalFrame()
  const { api, prefix } = frame
  const { toast } = useToast()
  const words = useRefusalWords()
  const [archive, setArchive] = useState(false)
  // N33 F2: the kind chip and the bar live in the address: a link, Back and a reload keep them.
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const address = useMemo(() => customersAddressOf(params), [params])
  const addressRef = useRef(address)
  addressRef.current = address
  const go = useCallback((next: Partial<CustomersAddress>) => router.replace(`${pathname}${customersQueryOf({ ...addressRef.current, ...next })}`, { scroll: false }), [pathname, router])
  const host = useListFilterHost()
  const term = CUSTOMERS_BAR.term(address)
  // A link's term this person cannot use is not sent: the page says so in place of the rows.
  const sent = sentTerm(PORTAL_CUSTOMERS_FILTERS, term, host ? (permission) => host.can(permission) : null)
  const book = useBook(api, archive, { f: sent })
  const mayManage = frame.me.permissions.includes('portal.brandCustomers.manage') && !frame.me.preview && (book.state.kind !== 'ready' || book.state.book.may.manage)
  const { put, reload } = book
  const { save, run, refuse } = useBookWrite(reload)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<readonly string[]>([])
  const [bin, setBin] = useState<readonly string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [acceptRefused, setAcceptRefused] = useState<string | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])

  usePortalBand({
    title: t('title.customers'),
    actions: money ? [{ id: 'payments', label: t('head.payments'), href: `${prefix}/customers/payments`, icon: <Wallet size={16} aria-hidden /> }] : [],
  })

  const customers = book.state.kind === 'ready' ? book.state.book.customers : []
  const kindWord = useCallback((kind: BookKind) => t(`kind.${kind}`), [t])
  const shown = useMemo(() => customersShown(customers, query, kindWord), [customers, query, kindWord])
  const kinds = book.state.kind === 'ready' ? book.state.book.counts.kinds : NO_COUNTS.kinds
  const counts = useMemo(() => kindChipCounts(kinds), [kinds])
  const onChip = useCallback((next: KindFilter) => go(CUSTOMERS_BAR.view(addressRef.current, next)), [go])
  // N33 F2: the bar above the grid (its choices the brand's own book's, read on the server).
  const bar = listFilter(PORTAL_CUSTOMERS_FILTERS, {
    term,
    onTerm: (next) => go(CUSTOMERS_BAR.change(addressRef.current, next)),
    words: { kind: (kind) => t(`kind.${kind}`) },
    labels: { owes: t('bar.owes'), openOrder: t('bar.openOrder'), city: t('field.city') },
  })
  const noRows = useNoRows(bar, book.state.kind === 'ready' ? customers.length : undefined)
  const picked = useMemo(() => customers.filter((customer) => selected.includes(customer.id)), [customers, selected])

  // ---- the typed cells -----------------------------------------------------------------------------------------------------------
  const onNew = useCallback(
    async (name: string): Promise<boolean> => {
      const customer = await run(() => newCustomer(api, name))
      if (!customer) return false
      toast(t('grid.newDone'), 'success')
      // owr-s3-8 (look C-19): the first row stands in the archive too (design custPage); a customer typed there is in use, so the
      // archive's rows are read again (it does not show there) instead of being put among the archived ones.
      if (archive) {
        reload()
        return true
      }
      put(customer)
      focusCell(`${customer.id}|phone`) // round 36 (W1-50): after a new customer you are in its Phone field
      return true
    },
    [api, run, put, reload, archive, toast, t],
  )
  const onSet = useCallback(
    async (customer: BookCustomer, cell: CustomerCell, typed: string): Promise<boolean> => {
      if (cell === 'name') {
        if (!typed) {
          refuse(t('refused.NAME_NEEDED'))
          return false
        }
        const answer = await run(() => patchCustomer(api, customer.id, customer.version, { name: typed }))
        if (answer) put(answer)
        return !!answer
      }
      const field = cell === 'contact' ? 'name' : cell
      const answer = await run(async () => {
        let contact = mainContact(customer)
        if (!contact) {
          const withContact = await addContact(api, customer.id)
          contact = mainContact(withContact)
          if (!contact) return withContact
        }
        return patchContact(api, contact.id, contact.version, field === 'name' ? { name: typed } : field === 'phone' ? { phone: typed } : { email: typed })
      })
      if (answer) put(answer)
      return !!answer
    },
    [api, run, refuse, put, t],
  )
  const onKind = useCallback(
    (customer: BookCustomer, kind: BookKind) => {
      if (kind === customer.kind) return
      void run(() => patchCustomer(api, customer.id, customer.version, { kind })).then((answer) => {
        if (!answer) return
        put(answer)
        reload() // N33 F2: the chips count on the server, and the bar may no longer keep it
      })
    },
    [api, run, put, reload],
  )
  const onBack = useCallback(
    (customer: BookCustomer) => {
      void run(() => bringBack(api, customer.id, customer.version)).then((answer) => {
        if (!answer) return
        toast(t('grid.back'), 'success')
        reload()
      })
    },
    [api, run, reload, toast, t],
  )
  const context = useMemo(() => ({ prefix, mayManage, pictures, onNew, onSet, onKind, onBack }), [prefix, mayManage, pictures, onNew, onSet, onKind, onBack])

  // ---- the bulk bar ---------------------------------------------------------------------------------------------------------------
  const mails = mailsOf(picked)
  const onBulkKind = async (kind: BookKind) => {
    const changed = await run(() => setKind(api, selected, kind))
    if (changed === null) return
    toast(changed > 0 ? t('grid.kindDone', { count: changed }) : t('grid.kindNone'), 'success')
    reload()
  }
  const onExport = async () => {
    const bytes = await run(() => exportBook(api, selected, false, locale === 'it' ? 'it' : 'en', { f: sent }))
    if (!bytes) return
    saveFile(bytes, `${t('title.customers')}.xlsx`, XLSX_TYPE)
    toast(t('grid.exported', { count: selected.length || customers.length }), 'success')
  }
  const onDelete = async () => {
    if (!bin) return
    setBusy(true)
    try {
      const answer = await deleteCustomers(api, bin)
      setBin(null)
      if (bin.length === 1) toast(answer.deleted > 0 ? t('bin.doneGone') : t('bin.doneArch'), 'success')
      else toast(answer.archived > 0 ? t('bin.doneManyArch', { deleted: answer.deleted, archived: answer.archived }) : t('bin.doneMany', { deleted: answer.deleted }), 'success')
      reload()
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusy(false)
    }
  }
  // owr-s3-8 (look C-3): the actions only — the grid draws them in the band under its bar, with "n selected" and Clear (design bulkBar)
  const bulk =
    selected.length > 0 ? (
      <>
        {mails.length > 0 ? (
          <Button asChild size="sm" variant="primary">
            <a href={mailMany(mails, '', '')} target="_blank" rel="noopener noreferrer">
              <Mail size={14} aria-hidden />
              {t('grid.mailSelected', { count: mails.length })}
            </a>
          </Button>
        ) : (
          <Button size="sm" heldReason={t('grid.noMail')}>
            <Mail size={14} aria-hidden />
            {t('grid.noMail')}
          </Button>
        )}
        {mayManage ? (
          <Select
            size="sm"
            value=""
            className="fw-book-bulksel"
            aria-label={t('grid.setKindLabel')}
            onChange={(event) => {
              const kind = event.target.value as BookKind
              if (kind) void onBulkKind(kind)
            }}
          >
            <option value="">{t('grid.setKind')}</option>
            {BOOK_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kind.${kind}`)}
              </option>
            ))}
          </Select>
        ) : null}
        <Button size="sm" onClick={() => void onExport()}>
          <Download size={14} aria-hidden />
          {t('grid.export')}
        </Button>
        {archive || !mayManage ? null : (
          <Button size="sm" onClick={() => setBin(selected)}>
            <Trash2 size={14} aria-hidden />
            {t('grid.delete', { count: selected.length })}
          </Button>
        )}
      </>
    ) : null

  // ---- the art. 28 gate -----------------------------------------------------------------------------------------------------------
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

  return (
    <div className="fw-book-page">
      <OwnNote />
      <ListFilterBar filter={bar} />
      {book.state.kind === 'failed' ? (
        <BookFailed onRetry={book.reload} />
      ) : book.state.kind === 'loading' ? (
        <BookReading />
      ) : noRows.refused ? (
        noRows.instead
      ) : (
        <CustomersGrid
          t={t}
          customers={customers}
          shown={shown}
          counts={counts}
          filter={address.kind}
          onFilter={onChip}
          query={query}
          onQuery={setQuery}
          archive={archive}
          archivedCount={book.state.book.archived}
          onArchive={() => {
            setSelected([])
            setArchive((value) => !value)
          }}
          ordersLinked={ordersLinked(customers)}
          saveWords={<SaveWords save={save} />}
          bulk={bulk}
          selectedCount={selected.length}
          onSelected={setSelected}
          context={context}
        />
      )}
      {book.state.kind === 'ready' && !noRows.refused ? noRows.instead : null}
      {bin ? <DeleteWindow customers={customers.filter((customer) => bin.includes(customer.id))} busy={busy} onCancel={() => setBin(null)} onDelete={() => void onDelete()} /> : null}
    </div>
  )
}
