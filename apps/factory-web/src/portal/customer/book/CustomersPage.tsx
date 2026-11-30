'use client'

import { useCallback, useMemo, useState } from 'react'
import { Download, Mail, Trash2, Wallet } from 'lucide-react'
import { Button, Select } from '@nexus/ui/primitives'
import { useToast } from '@nexus/ui/components'
import { GridSelectionActions, SelectionLabel } from '@nexus/ui/grid'
import { isApiError } from '../../../lib/api/errors'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { acceptAgreement, bringBack, deleteCustomers, exportBook, fetchCustomers, newCustomer, patchCustomer, setKind, BOOK_KINDS, type BookKind, type CustomerRecord, type CustomerRow, type Customers } from './api'
import { BOOK_NS, XLSX_TYPE, customersShown, kindCounts, mailMany, mailsOf, ordersLinked, rowOfRecord, type KindFilter } from './model'
import { useBookRead, useBookWrite, useRefusalWords } from './use-book'
import { AcceptView } from './view/AcceptView'
import { focusCell } from './view/BookInput'
import { CustomersGrid, type CustomerCell } from './view/CustomersGrid'
import { DeleteWindow } from './view/DeleteWindow'
import { OwnNote, SaveWords, saveFile } from './view/parts'
import { BookFailed, BookReading } from './view/states'

/**
 * owr-s3-2 step 1 — Customers › YOUR CUSTOMERS (design `crm.js` custPage; walks 30, 41): the band "Your customers" with "Payments" (only
 * with prices), the lock note, the grid (or one block per customer on a phone), the bulk bar (E-mail the selected · Set the kind… ·
 * Export · Delete…) and the Delete window. The art. 28 gate first. Every typed cell is ONE write (`PATCH /portal/brand-customers/:id`,
 * the grid's contact cells through `mainContact`); its answer (the whole customer) replaces the row. Nothing is sent anywhere: the talk
 * links open the brand's own apps.
 */
export function CustomersPage({ money }: { money: boolean }) {
  const t = useT(BOOK_NS)
  const locale = useLocale()
  const frame = usePortalFrame()
  const { api, prefix } = frame
  const { toast } = useToast()
  const words = useRefusalWords()
  const [archive, setArchive] = useState(false)
  const read = useCallback((signal: AbortSignal) => fetchCustomers(api, archive, signal), [api, archive])
  const book = useBookRead<Customers>(api, read, archive ? 'archive' : 'in-use')
  const { change, reload } = book
  const { save, run, refuse } = useBookWrite(reload)
  const [filter, setFilter] = useState<KindFilter>('ALL')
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

  const data = book.state.kind === 'ready' ? book.state.data : null
  const customers = useMemo(() => data?.customers ?? [], [data])
  const mayManage = (data?.may.manage ?? false) && frame.me.permissions.includes('portal.brandCustomers.manage') && !frame.me.preview
  const kindWord = useCallback((kind: BookKind) => t(`kind.${kind}`), [t])
  const shown = useMemo(() => customersShown(customers, filter, query, kindWord), [customers, filter, query, kindWord])
  const counts = useMemo(() => kindCounts(customers), [customers])
  const picked = useMemo(() => customers.filter((customer) => selected.includes(customer.id)), [customers, selected])

  /** A write's answer: the row is replaced (a new one comes at the end); a customer that left this list (archived) goes. */
  const put = useCallback(
    (record: CustomerRecord) =>
      change((current) => {
        const row = rowOfRecord(record)
        const here = row.archived === archive
        const at = current.customers.findIndex((each) => each.id === row.id)
        const list = !here ? current.customers.filter((each) => each.id !== row.id) : at < 0 ? [...current.customers, row] : current.customers.map((each) => (each.id === row.id ? row : each))
        return { ...current, customers: list }
      }),
    [change, archive],
  )

  // ---- the typed cells -----------------------------------------------------------------------------------------------------------
  const onNew = useCallback(
    async (name: string): Promise<boolean> => {
      const record = await run(() => newCustomer(api, name))
      if (!record) return false
      put(record)
      toast(t('grid.newDone'), 'success')
      focusCell(`${record.id}|phone`) // round 36 (W1-50): after a new customer you are in its Phone field
      return true
    },
    [api, run, put, toast, t],
  )
  const onSet = useCallback(
    async (customer: CustomerRow, cell: CustomerCell, typed: string): Promise<boolean> => {
      if (cell === 'name' && !typed) {
        refuse(t('refused.NAME_NEEDED'))
        return false
      }
      const value = typed === '' ? null : typed
      const patch = cell === 'name' ? { name: typed } : { mainContact: cell === 'contact' ? { name: value } : cell === 'phone' ? { phone: value } : { email: value } }
      const record = await run(() => patchCustomer(api, customer.id, customer.version, patch))
      if (record) put(record)
      return !!record
    },
    [api, run, refuse, put, t],
  )
  const onKind = useCallback(
    (customer: CustomerRow, kind: BookKind) => {
      if (kind === customer.kind) return
      void run(() => patchCustomer(api, customer.id, customer.version, { kind })).then((record) => record && put(record))
    },
    [api, run, put],
  )
  const onBack = useCallback(
    (customer: CustomerRow) => {
      void run(() => bringBack(api, customer.id, customer.version)).then((record) => {
        if (!record) return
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
    const bytes = await run(() => exportBook(api, selected, locale === 'it' ? 'it' : 'en'))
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
  const bulk =
    selected.length > 0 ? (
      <GridSelectionActions>
        <span className="fw-bk-selcount">{t('grid.selected', { count: selected.length })}</span>
        {mails.length > 0 ? (
          <Button asChild size="sm" variant="primary">
            <a href={mailMany(mails, '', '')} target="_blank" rel="noopener noreferrer">
              <Mail size={14} aria-hidden />
              <SelectionLabel>{t('grid.mailSelected', { count: mails.length })}</SelectionLabel>
            </a>
          </Button>
        ) : (
          <Button size="sm" heldReason={t('grid.noMail')}>
            <Mail size={14} aria-hidden />
            <SelectionLabel>{t('grid.noMail')}</SelectionLabel>
          </Button>
        )}
        {mayManage ? (
          <Select
            size="sm"
            value=""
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
        {mayManage ? (
          <Button size="sm" onClick={() => void onExport()}>
            <Download size={14} aria-hidden />
            <SelectionLabel>{t('grid.export')}</SelectionLabel>
          </Button>
        ) : null}
        {archive || !mayManage ? null : (
          <Button size="sm" onClick={() => setBin(selected)}>
            <Trash2 size={14} aria-hidden />
            <SelectionLabel>{t('grid.delete', { count: selected.length })}</SelectionLabel>
          </Button>
        )}
      </GridSelectionActions>
    ) : null

  // ---- the art. 28 gate -----------------------------------------------------------------------------------------------------------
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

  return (
    <div className="fw-bk-page">
      <OwnNote />
      {book.state.kind === 'failed' ? (
        <BookFailed onRetry={reload} />
      ) : !data ? (
        <BookReading />
      ) : (
        <CustomersGrid
          t={t}
          customers={customers}
          shown={shown}
          counts={counts}
          filter={filter}
          onFilter={setFilter}
          query={query}
          onQuery={setQuery}
          archive={archive}
          archivedCount={data.counts.archived}
          onArchive={() => {
            setSelected([])
            setArchive((value) => !value)
          }}
          ordersLinked={ordersLinked(customers)}
          saveWords={<SaveWords save={save} />}
          bulk={bulk}
          onSelected={setSelected}
          context={context}
        />
      )}
      {bin ? <DeleteWindow customers={customers.filter((customer) => bin.includes(customer.id))} busy={busy} onCancel={() => setBin(null)} onDelete={() => void onDelete()} /> : null}
    </div>
  )
}
