'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Download } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Pill } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { PageRefused } from '../../../../../list-frame/ListRefused' // gh-b-34 (VS9)
import { listKeys } from '../../../../../list-frame/model'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../../lib/empty/EmptyStart'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { InvoiceRow } from '../../../_shared/api'
import { dayInstant, money, PAY_TONE, payStateOf, SDI_TONE, sdiCodeOf } from '../../../_shared/model'
import { xmlHref } from '../../daily/model'
import { ReturnCreditDialog } from '../../daily/view/DailyDialogs'
import type { InvoicesListActions, InvoicesListModel } from '../list-model'
// N33: the filter bar.
import { INVOICE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { listFilter } from '../../../../../list-frame/filters/model'
import { KeyText } from '../../../../../lib/keys/keys'
import '../../../_shared/finance.css'

/** owr-gh-s2-held-reads: the role's refusal (readProblem of a 403): no Retry. */
const NOT_YOURS = 'problem.read.forbidden'

export type { InvoicesListActions, InvoicesListModel } from '../list-model'

/**
 * SCR-080 — the list of invoices (the tabs Not paid, Paid and All of Finance › Invoices): every invoice, deposit invoice and credit note
 * with its tax office and payment state, under the filter bar; the credit notes of a return (`?return=`). The shared list frame
 * (select-all, shift range, x; Export while rows are selected; keys only in the footer's info icon). Money only with the price grain: the
 * columns are absent, never zero. What waits for a person is the page's first tab (../../desk).
 */
export function InvoicesListView({ model, actions }: { model: InvoicesListModel; actions?: InvoicesListActions }) {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', 'lists']}>
      <InvoicesList model={model} actions={actions} />
    </WithMessages>
  )
}

function InvoicesList({ model, actions }: { model: InvoicesListModel; actions?: InvoicesListActions }) {
  const t = useT('finance')
  const d = useT('finance-daily')
  const lists = useT('lists')
  const locale = useLocale()
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const items = model.list.items
  const rowsKey = items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  const day = (value: string | null) => (value ? formatDate(dayInstant(value), { locale }) : '—')
  const invoiceHref = (id: string) => `${model.prefix}/finance/invoices/${id}`

  // ---- All invoices -----------------------------------------------------------------------------------------------------------
  const columns = useMemo<ColDef<InvoiceRow>[]>(() => {
    const NumberCell = ({ data }: ICellRendererParams<InvoiceRow>) =>
      data ? (
        <span className="fw-fin-cell">
          <Link className="fw-fin-link" href={invoiceHref(data.id)}>
            {data.number ?? t('list.draft')}
          </Link>
          <span className="fw-fin-cell-sub">{data.filesPending ? t('list.filesPending') : data.issueDate ? day(data.issueDate) : t('list.createdOn', { date: formatDate(data.createdAt, { locale }) })}</span>
        </span>
      ) : null
    const TypeCell = ({ data }: ICellRendererParams<InvoiceRow>) =>
      data ? (
        <span className="fw-fin-cell">
          <span>{t(`docType.${data.docType}`)}</span>
          {!model.abroad && <span className="fw-fin-cell-sub">{data.docType}</span>}
        </span>
      ) : null
    const CustomerCell = ({ data }: ICellRendererParams<InvoiceRow>) => (data ? <span className="fw-fin-ellipsis">{data.partyName || '—'}</span> : null)
    const SdiCell = ({ data }: ICellRendererParams<InvoiceRow>) => {
      if (!data) return null
      const code = sdiCodeOf(data.status)
      return <Pill tone={SDI_TONE[code]}>{t(`sdi.state.${code}`)}</Pill>
    }
    const PayCell = ({ data }: ICellRendererParams<InvoiceRow>) => {
      if (!data) return null
      const pay = payStateOf(data, model.today)
      if (!pay || pay.state === 'NONE') return <span>—</span>
      return (
        <span className="fw-fin-cell">
          <Pill tone={PAY_TONE[pay.state]}>{t(`pay.${pay.state}`, { count: pay.days })}</Pill>
          {(pay.state === 'PART_PAID' || pay.state === 'OVERDUE') && <span className="fw-fin-cell-sub fw-sum-line">{t('list.openAmount', { amount: money(data.openAmount, data.currency, locale) })}</span>}
        </span>
      )
    }
    const Amount = (field: 'netTotal' | 'vatTotal' | 'grossTotal') =>
      function AmountCell({ data }: ICellRendererParams<InvoiceRow>) {
        return data ? <span className="fw-fin-num">{money(data[field], data.currency, locale)}</span> : null
      }
    const DueCell = ({ data }: ICellRendererParams<InvoiceRow>) => (data ? <span>{data.dueDate && (data.docType === 'TD01' || data.docType === 'TD24') ? day(data.dueDate) : '—'}</span> : null)
    return [
      { colId: 'number', headerName: t('col.number'), field: 'number', minWidth: 140, flex: 1, cellRenderer: NumberCell },
      { colId: 'type', headerName: t('col.type'), field: 'docType', minWidth: 140, flex: 0.9, cellRenderer: TypeCell },
      { colId: 'customer', headerName: t('col.customer'), field: 'partyName', minWidth: 160, flex: 1.4, cellRenderer: CustomerCell },
      ...(model.can.price
        ? [
            { colId: 'net', headerName: t('col.net'), minWidth: 100, flex: 0.7, type: 'rightAligned', cellRenderer: Amount('netTotal') },
            { colId: 'vat', headerName: t('col.vat'), minWidth: 90, flex: 0.6, type: 'rightAligned', cellRenderer: Amount('vatTotal') },
            { colId: 'gross', headerName: t('col.gross'), minWidth: 110, flex: 0.8, type: 'rightAligned', cellRenderer: Amount('grossTotal') },
          ]
        : []),
      // The tax office's own channel is Italy's: outside it there is no such state.
      ...(model.abroad ? [] : [{ colId: 'sdi', headerName: t('col.sdi'), field: 'status' as const, minWidth: 150, flex: 1, cellRenderer: SdiCell }]),
      ...(model.can.price ? [{ colId: 'pay', headerName: t('col.payment'), minWidth: 150, flex: 1, cellRenderer: PayCell }] : []),
      { colId: 'due', headerName: t('col.due'), field: 'dueDate', minWidth: 100, flex: 0.7, cellRenderer: DueCell },
      actionsColumn<InvoiceRow>({
        items: (data) => [
          { id: 'open', label: t('list.open'), href: invoiceHref(data.id) },
          { id: 'tab', label: t('list.openNewTab'), href: invoiceHref(data.id), target: '_blank' },
          ...(data.status === 'DRAFT' ? [{ id: 'issue', label: t('step.issue'), href: `${invoiceHref(data.id)}?tab=lines` }] : model.abroad ? [] : [{ id: 'sdi', label: t('tab.sdi'), href: `${invoiceHref(data.id)}?tab=sdi` }]),
          ...(model.can.recordPayments && (data.openAmount ?? 0) > 0 ? [{ id: 'pay', label: t('step.recordPayment'), href: `${model.prefix}/finance/payments?new=1&invoice=${data.id}` }] : []),
          // B-W2a-80: the row verbs Credit note and the readable XML (a new tab).
          ...(data.status !== 'DRAFT' && data.docType !== 'TD04' && model.can.manageInvoices ? [{ id: 'credit', label: t('action.creditNote'), href: `${invoiceHref(data.id)}?tab=lines&do=credit` }] : []),
          ...(data.status !== 'DRAFT' && !data.filesPending && !model.abroad ? [{ id: 'xml', label: d('xml.open'), href: xmlHref(model.prefix, data.id), target: '_blank' as const }] : []),
        ],
        menuLabel: (data) => t('list.rowMenu', { number: data.number ?? t('list.draft') }),
      }),
    ]
  }, [t, d, locale, model.prefix, model.today, model.can.price, model.can.recordPayments, model.can.manageInvoices, model.abroad])

  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const term = model.filter ?? ''
  // N33: the bar above every invoice.
  const invoiceFilter = listFilter(INVOICE_FILTERS, {
    term,
    onTerm: (next) => actions?.onFilter?.(next),
    words: { type: (value) => t(`docType.${value}`), status: (value) => t(`invoiceStatus.${value}`), payment: (value) => t(value === 'OVERDUE' ? 'pay.overdueAny' : `pay.${value}`) },
  })
  const state = model.list.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.list.problem)} action={model.list.problem === NOT_YOURS ? undefined : <Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 && (!term || model.tabAlone) /* N33: the frame says that no row has these filters */ ? (
    <EmptyStart title={t(`list.empty.${model.tabAlone ?? 'all'}`)} line={t(`list.empty.${model.tabAlone ?? 'all'}Line`)} press={model.goodsHref ? { words: t('list.empty.goods'), href: model.goodsHref } : null} />
  ) : undefined

  // gh-b-34 (glitch hunt V03-P09#4, VS9): without invoices.view every read here is refused (the container asks nothing): the page says
  // so ONCE, no "Couldn't load …" with its Columns and Export.
  if (!model.can.viewInvoices) {
    return (
      <div className="fw-fin">
        <PageRefused />
      </div>
    )
  }

  return (
    <div className="fw-fin">
      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={t(model.notice.words.key, model.notice.words.params)}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('common.dismiss')}
              </Button>
            ) : undefined
          }
        />
      )}

      <section className="fw-fin-section" aria-label={t('list.title')}>
        <ListFrame<InvoiceRow>
          label={t('list.title')}
          rows={state ? [] : items}
          rowId={(row) => row.id}
          columns={columns}
          count={items ? t(model.list.more ? 'list.countMore' : 'list.count', { count: items.length }) : '—'}
          filter={invoiceFilter}
          selection={{
            selected,
            onChange: setSelected,
            actions: (
              <Button size="sm" variant="primary" aria-label={t('bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
                <Download size={13} aria-hidden /> <SelectionLabel>{t('bulk.export', { count: picked.length })}</SelectionLabel>
              </Button>
            ),
          }}
          updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
          more={model.list.more && items && items.length > 0 ? { label: t('list.more'), onMore: () => actions?.onMore?.() } : null}
          onHelp={() => setHelp(true)}
          onOpen={(row) => actions?.onOpen?.(row.id)}
          state={state}
          focusRow={model.focusRow}
        />
      </section>

      {model.dialog?.kind === 'returnCredit' && (
        <ReturnCreditDialog
          answer={model.returnCredit?.value ?? null}
          readProblem={model.returnCredit?.problem ?? null}
          busy={model.busy}
          problem={model.dialogProblem}
          can={model.can}
          prefix={model.prefix}
          onRetry={() => actions?.onRetryReturnCredit?.()}
          onCreate={(lineIds) => actions?.onCreateReturnCredit?.(lineIds)}
          onClose={() => actions?.onDialog?.(null)}
        />
      )}

      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('list.keysTitle')} size="sm">
          <ul className="fw-fin-list">
            {listKeys([], true).map((entry) => (
              <li key={entry.does}>
                <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}
