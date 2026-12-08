'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Download, FilePlus2, MoreHorizontal } from 'lucide-react'
import { Banner, EmptyState, KeyValue, Menu, MetricStrip } from '@nexus/ui/components'
import { SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Checkbox, Pill, RadioCard, Select, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { PageRefused } from '../../../../../list-frame/ListRefused' // gh-b-34 (VS9)
import { listKeys, type ListKey } from '../../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { hasRecordPage, recordAddress } from '../../../../../lib/records/record-links'
import { WithMessages } from '../../../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import type { InvoiceRow, QueueCustomer, QueueDdt } from '../../../_shared/api'
import {
  countText,
  dayInstant,
  DEADLINE_TONE,
  deadlineWords,
  ddtHeld,
  ddtLeft,
  money,
  PAY_TONE,
  payStateOf,
  ROW_VIEWS,
  SDI_TONE,
  sdiCodeOf,
  selectionHeld,
  suggestedType,
  TILES,
  type RowView,
} from '../../../_shared/model'
import { DialogFrame } from '../../../_shared/parts'
import { bulkWords, ddtDeadline, deferredDdtIds, deferredHeld, deferredTile, freightWords, groupOf, monthWords, SHIPPED_VIEWS, xmlHref, type ShippedView } from '../../daily/model'
import { DeferredDialog, ReturnCreditDialog } from '../../daily/view/DailyDialogs'
import type { InvoicesDepthSlots, InvoicesListActions, InvoicesListModel } from '../list-model'
import { DEPTH } from '../../test-mode/depth'
// B-W2b-GB02 (G148): the shipments that left without a DDT, not invoiced.
import { ShippedWithoutDdt, shipmentRowsOf } from './ShippedWithoutDdt'
import '../../../_shared/finance.css'

/** owr-gh-s2-held-reads: the role's refusal (readProblem of a 403): no Retry. */
const NOT_YOURS = 'problem.read.forbidden'

export type { InvoicesDepthSlots, InvoicesListActions, InvoicesListModel } from '../list-model'

/** One DDT row of "Shipped, not invoiced", with its customer (the rows are grouped by customer: sorted, named). */
interface ShippedRow extends QueueDdt {
  customer: QueueCustomer
  monthDeadline: QueueCustomer['months'][number]['deadline']
}

/**
 * SCR-080 — Invoices (Finance; design finance.invoices): where invoices stand (tiles = saved views; Rejected and
 * Shipped, not invoiced first), the rejected notice with SDI's deadline (Fix now opens the record's SDI tab), "Shipped,
 * not invoiced" — every DDT not yet invoiced, by customer, with its value, the deposit paid on its orders, the type the
 * rule suggests and the legal deadline (TD01: the DDT's date + 12 days; TD24: the 15th of the next month); choosing DDTs
 * of one customer and month makes one draft — and every invoice, deposit invoice and credit note with its SDI and
 * payment state. Both lists are the shared list frame (select-all, shift range, x; bulk actions while rows are
 * selected; keys only in the footer's info icon). Money only with the price grain: the columns are absent, never zero.
 */
export function InvoicesListView({ model, actions, depth }: { model: InvoicesListModel; actions?: InvoicesListActions; /** B-W2b-417. */ depth?: InvoicesDepthSlots }) {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', DEPTH, 'lists']}>
      <InvoicesList model={model} actions={actions} depth={depth} />
    </WithMessages>
  )
}

const shippedRowsOf = (model: InvoicesListModel): ShippedRow[] | null => {
  if (!model.queue.value) return null
  const rows = model.queue.value.customers.flatMap((customer) =>
    customer.ddts.map((ddt) => ({ ...ddt, customer, monthDeadline: customer.months.find((month) => month.ddtIds.includes(ddt.ddtId))?.deadline ?? null })),
  )
  // B-W2a-80: the tile's saved filter — the DDTs a deferred invoice due by the 15th takes.
  if (model.shippedView !== 'deferred') return rows
  const ids = deferredDdtIds(model.deferred ?? null)
  return rows.filter((row) => ids.has(row.ddtId))
}

function InvoicesList({ model, actions, depth }: { model: InvoicesListModel; actions?: InvoicesListActions; depth?: InvoicesDepthSlots }) {
  const t = useT('finance')
  const d = useT('finance-daily')
  const w = useT(DEPTH)
  const lists = useT('lists')
  const locale = useLocale()
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [shippedSelected, setShippedSelected] = useState<readonly string[]>(model.shippedSelected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const items = model.list.items
  const shipped = useMemo(() => shippedRowsOf(model), [model])
  const rowsKey = items?.map((row) => row.id).join(',') ?? ''
  const shippedKey = shipped?.map((row) => row.ddtId).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  useEffect(() => setShippedSelected((current) => current.filter((id) => shippedKey.includes(id))), [shippedKey])
  const day = (value: string | null) => (value ? formatDate(dayInstant(value), { locale }) : '—')
  const invoiceHref = (id: string) => `${model.prefix}/finance/invoices/${id}`

  // c: Invoice shipped goods (the design's key) — never while typing or inside a dialog. The frames keep / j k x Enter ?.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || help || model.dialog) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === 'c' && model.can.manageInvoices) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'fromDdts', ddtIds: [], partyId: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('list.keyInvoiceShipped') }]

  // ---- Shipped, not invoiced --------------------------------------------------------------------------------------------
  // B-W2a-80: a DDT's verbs — invoice it alone, the month's deferred invoice of its customer, its draft. The cell reads the
  // page's latest state through a ref, so the grid's columns stay the same object between renders.
  const deferredState = model.deferred ?? null
  const latest = useRef({ deferred: deferredState, rows: shipped ?? [], can: model.can, actions, prefix: model.prefix })
  latest.current = { deferred: deferredState, rows: shipped ?? [], can: model.can, actions, prefix: model.prefix }
  const ShippedMoreCell = useMemo(
    () =>
      function ShippedMore({ data }: ICellRendererParams<ShippedRow>) {
        if (!data) return null
        const now = latest.current
        const group = groupOf(now.deferred, data.ddtId)
        const groupWait = group ? deferredHeld(group, now.rows, now.can) : null
        const ddtWait = ddtHeld(data)
        return (
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': d('deferred.rowMenu', { number: data.number }) }}
            items={[
              { id: 'one', label: d('deferred.invoiceOne'), disabled: !now.can.manageInvoices || !!ddtWait, description: !now.can.manageInvoices ? t('held.noManage') : ddtWait ? t(ddtWait.key) : undefined, onSelect: () => latest.current.actions?.onDialog?.({ kind: 'fromDdts', ddtIds: [data.ddtId], partyId: data.partyId }) },
              ...(group
                ? [
                    {
                      id: 'month',
                      label: d('deferred.monthVerb', { month: monthWords(group.month, locale), count: group.ddts.length }),
                      disabled: !!groupWait,
                      description: groupWait ? d(groupWait.key, groupWait.params) : undefined,
                      onSelect: () => latest.current.actions?.onDialog?.({ kind: 'deferred', group }),
                    },
                  ]
                : []),
              ...data.drafts.map((id, index) => ({ id: `draft-${index}`, label: t('shipped.openDraft'), href: `${now.prefix}/finance/invoices/${id}` })),
            ]}
          />
        )
      },
    [locale, t, d],
  )
  const shippedColumns = useMemo<ColDef<ShippedRow>[]>(() => {
    const CustomerCell = ({ data }: ICellRendererParams<ShippedRow>) =>
      data ? (
        <span className="fw-fin-cell">
          <span className="fw-fin-ellipsis">{data.customer.legalName}</span>
          <span className="fw-fin-cell-sub">{data.customer.code}</span>
        </span>
      ) : null
    const DdtCell = ({ data }: ICellRendererParams<ShippedRow>) =>
      data ? (
        <span className="fw-fin-cell">
          {hasRecordPage('Shipment', OFFICE_PAGES) ? (
            <Link className="fw-fin-link" href={`${model.prefix}${recordAddress({ type: 'Shipment', id: data.shipmentId }, OFFICE_PAGES)}`}>
              {t('shipped.ddt', { number: data.number })}
            </Link>
          ) : (
            <span>{t('shipped.ddt', { number: data.number })}</span>
          )}
          <span className="fw-fin-cell-sub">{day(data.date)}</span>
        </span>
      ) : null
    const OrdersCell = ({ data }: ICellRendererParams<ShippedRow>) =>
      data ? (
        <span className="fw-fin-chips">
          {data.orders.map((order) =>
            hasRecordPage('SalesOrder', OFFICE_PAGES) && model.can.viewOrders ? (
              <Link key={order.id} className="fw-fin-link" href={`${model.prefix}${recordAddress({ type: 'SalesOrder', id: order.id }, OFFICE_PAGES)}`}>
                {order.number}
              </Link>
            ) : (
              <span key={order.id}>{order.number}</span>
            ),
          )}
        </span>
      ) : null
    const PiecesCell = ({ data }: ICellRendererParams<ShippedRow>) => {
      if (!data) return null
      const left = ddtLeft(data)
      return (
        <span className="fw-fin-cell">
          <span>{t('shipped.pieces', { count: left.toInvoice })}</span>
          <span className="fw-fin-cell-sub">{left.inDraft > 0 ? t('shipped.inDraft', { count: left.inDraft }) : t('shipped.lines', { count: data.lines.length })}</span>
        </span>
      )
    }
    const ValueCell = ({ data }: ICellRendererParams<ShippedRow>) => {
      if (!data) return null
      const freight = freightWords(data)
      return (
        <span className="fw-fin-cell fw-fin-num">
          <span>{money(data.valueAmount, 'EUR', locale)}</span>
          {freight && <span className="fw-fin-cell-sub">{d(freight.key, { amount: money(freight.amount, data.freight?.currency ?? 'EUR', locale) })}</span>}
        </span>
      )
    }
    const DepositCell = ({ data }: ICellRendererParams<ShippedRow>) => (data ? <span className="fw-fin-num">{data.depositPaidAmount ? money(data.depositPaidAmount, 'EUR', locale) : '—'}</span> : null)
    const TypeCell = ({ data }: ICellRendererParams<ShippedRow>) => {
      if (!data) return null
      // B-W2a-54: the deadline by the customer's preset names the type its goods get; else W1's rule.
      const type = data.deadline?.docType ?? (data.immediate.state === 'LATE' && data.monthDeadline?.state !== 'LATE' ? 'TD24' : (data.customer.months.find((month) => month.ddtIds.includes(data.ddtId))?.suggested ?? 'TD01'))
      return (
        <span className="fw-fin-cell">
          <span className="fw-fin-ellipsis" title={t(`shipType.${type}`)}>
            {t(`shipType.${type}`)}
          </span>
          <span className="fw-fin-cell-sub">{data.customer.invoiceTiming ? d(`deferred.timing.${data.customer.invoiceTiming}`, { code: type }) : type}</span>
        </span>
      )
    }
    const DeadlineCell = ({ data }: ICellRendererParams<ShippedRow>) => {
      if (!data) return null
      const deadline = ddtDeadline(data, data.monthDeadline)
      const words = deadlineWords(deadline)
      return (
        <span className="fw-fin-cell">
          <Pill tone={DEADLINE_TONE[deadline.state]}>{t(words.key, words.params)}</Pill>
          <span className="fw-fin-cell-sub">{t('shipped.dueBy', { date: day(deadline.dueBy) })}</span>
        </span>
      )
    }
    const DraftCell = ({ data }: ICellRendererParams<ShippedRow>) =>
      data ? (
        data.drafts.length > 0 ? (
          <span className="fw-fin-chips">
            {data.drafts.map((id) => (
              <Link key={id} className="fw-fin-link" href={invoiceHref(id)}>
                {t('shipped.openDraft')}
              </Link>
            ))}
          </span>
        ) : (
          <span>—</span>
        )
      ) : null
    return [
      // owr-gh-s2-visual (V03-P09): at 1440 the shipped table was 31 px wider than its card — the pinned "More" covered the draft link
      // ("Open the d"), and Orders cut "SEED-SO-000(2)", Suggested type "Monthly deferred in". The widths below fit the card (1,303 of
      // 1,310 px with the box column) and give each its words: an order number, the type, "Open the draft"; the customer and the money
      // give back what they did not use (the customer ends in "…" with its code under it).
      { colId: 'customer', headerName: t('col.customer'), minWidth: 140, flex: 1.4, cellRenderer: CustomerCell },
      { colId: 'ddt', headerName: t('col.ddt'), minWidth: 120, flex: 0.9, cellRenderer: DdtCell },
      { colId: 'orders', headerName: t('col.orders'), minWidth: 132, flex: 0.9, cellRenderer: OrdersCell },
      { colId: 'pieces', headerName: t('col.toInvoice'), minWidth: 120, flex: 0.8, cellRenderer: PiecesCell },
      ...(model.can.price
        ? [
            { colId: 'value', headerName: t('col.value'), minWidth: 118, flex: 0.9, type: 'rightAligned', cellRenderer: ValueCell },
            { colId: 'deposit', headerName: t('col.depositPaid'), minWidth: 120, flex: 0.9, type: 'rightAligned', cellRenderer: DepositCell },
          ]
        : []),
      { colId: 'type', headerName: t('col.suggested'), minWidth: 178, flex: 1, cellRenderer: TypeCell },
      { colId: 'deadline', headerName: t('col.deadline'), minWidth: 136, flex: 1, cellRenderer: DeadlineCell },
      { colId: 'draft', headerName: t('col.draft'), minWidth: 124, flex: 0.7, cellRenderer: DraftCell },
      { colId: 'more', headerName: t('col.more'), minWidth: 72, maxWidth: 72, pinned: 'right', sortable: false, suppressHeaderMenuButton: true, suppressMovable: true, cellRenderer: ShippedMoreCell },
    ]
  }, [t, d, locale, model.prefix, model.can.price, model.can.viewOrders, ShippedMoreCell])

  const pickedShipped = (shipped ?? []).filter((row) => shippedSelected.includes(row.ddtId))
  const shippedWait = selectionHeld(pickedShipped)
  const createHeld = !model.can.manageInvoices ? t('held.noManage') : shippedWait ? t(shippedWait.key) : null
  const bulk = bulkWords(pickedShipped, deferredState)
  const shippedState = model.queue.problem ? (
    // owr-gh-s2-held-reads: a refusal of the role is not tried again (the page asks nothing without invoices.view).
    <EmptyState title={t('shipped.failed')} description={t(model.queue.problem)} action={model.queue.problem === NOT_YOURS ? undefined : <Button size="sm" onClick={() => actions?.onRetryQueue?.()}>{t('common.retry')}</Button>} />
  ) : shipped && shipped.length === 0 ? (
    model.shippedView === 'deferred' ? (
      <EmptyState title={d('deferred.empty.title')} description={d('deferred.empty.body')} action={<Button size="sm" onClick={() => actions?.onShippedView?.('all')}>{d('deferred.showAll')}</Button>} />
    ) : shipmentRowsOf(model).length > 0 ? (
      // B-W2b-GB02 (G148): no DDT waits, but a shipment without a DDT does (its list follows).
      <EmptyState title={t('shipped.noDdt.emptyDdts.title')} description={t('shipped.noDdt.emptyDdts.body')} />
    ) : (
      <EmptyState title={t('shipped.empty.title')} description={t('shipped.empty.body')} />
    )
  ) : undefined
  const shippedTools = (
    <Select size="sm" aria-label={d('deferred.rowsLabel')} value={model.shippedView ?? 'all'} onChange={(event) => actions?.onShippedView?.(event.target.value as ShippedView)}>
      {SHIPPED_VIEWS.map((view) => (
        <option key={view} value={view}>
          {d(`deferred.rows.${view}`)}
        </option>
      ))}
    </Select>
  )
  const deferredMetric = deferredTile(deferredState)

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
          <span className="fw-fin-cell-sub">{data.docType}</span>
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
          {(pay.state === 'PART_PAID' || pay.state === 'OVERDUE') && <span className="fw-fin-cell-sub">{t('list.openAmount', { amount: money(data.openAmount, data.currency, locale) })}</span>}
        </span>
      )
    }
    const Amount = (field: 'netTotal' | 'vatTotal' | 'grossTotal') =>
      function AmountCell({ data }: ICellRendererParams<InvoiceRow>) {
        return data ? <span className="fw-fin-num">{money(data[field], data.currency, locale)}</span> : null
      }
    const DueCell = ({ data }: ICellRendererParams<InvoiceRow>) => (data ? <span>{data.dueDate && (data.docType === 'TD01' || data.docType === 'TD24') ? day(data.dueDate) : '—'}</span> : null)
    const MoreCell = ({ data }: ICellRendererParams<InvoiceRow>) =>
      data ? (
        <Menu
          label={<MoreHorizontal size={16} aria-hidden />}
          align="right"
          triggerProps={{ 'aria-label': t('list.rowMenu', { number: data.number ?? t('list.draft') }) }}
          items={[
            { id: 'open', label: t('list.open'), href: invoiceHref(data.id) },
            { id: 'tab', label: t('list.openNewTab'), href: invoiceHref(data.id), target: '_blank' },
            ...(data.status === 'DRAFT' ? [{ id: 'issue', label: t('step.issue'), href: `${invoiceHref(data.id)}?tab=lines` }] : [{ id: 'sdi', label: t('tab.sdi'), href: `${invoiceHref(data.id)}?tab=sdi` }]),
            ...(model.can.recordPayments && (data.openAmount ?? 0) > 0 ? [{ id: 'pay', label: t('step.recordPayment'), href: `${model.prefix}/finance/payments?new=1&invoice=${data.id}` }] : []),
            // B-W2a-80: the row verbs Credit note and the readable XML (a new tab).
            ...(data.status !== 'DRAFT' && data.docType !== 'TD04' && model.can.manageInvoices ? [{ id: 'credit', label: t('action.creditNote'), href: `${invoiceHref(data.id)}?tab=lines&do=credit` }] : []),
            ...(data.status !== 'DRAFT' && !data.filesPending ? [{ id: 'xml', label: d('xml.open'), href: xmlHref(model.prefix, data.id), target: '_blank' as const }] : []),
          ]}
        />
      ) : null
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
      { colId: 'sdi', headerName: t('col.sdi'), field: 'status', minWidth: 150, flex: 1, cellRenderer: SdiCell },
      ...(model.can.price ? [{ colId: 'pay', headerName: t('col.payment'), minWidth: 150, flex: 1, cellRenderer: PayCell }] : []),
      { colId: 'due', headerName: t('col.due'), field: 'dueDate', minWidth: 100, flex: 0.7, cellRenderer: DueCell },
      { colId: 'more', headerName: t('col.more'), minWidth: 72, maxWidth: 72, pinned: 'right', sortable: false, suppressHeaderMenuButton: true, suppressMovable: true, cellRenderer: MoreCell },
    ]
  }, [t, d, locale, model.prefix, model.today, model.can.price, model.can.recordPayments, model.can.manageInvoices])

  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const narrowed = model.rows !== 'all'
  const state = model.list.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.list.problem)} action={model.list.problem === NOT_YOURS ? undefined : <Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 ? (
    narrowed ? (
      <EmptyState title={t('list.noMatch.title')} description={t('list.noMatch.body')} action={<Button size="sm" onClick={() => actions?.onRows?.('all')}>{t('list.clearFilters')}</Button>} />
    ) : (
      <EmptyState title={t('list.empty.title')} description={t('list.empty.body')} />
    )
  ) : undefined

  const rowsSelect = (
    <Select size="sm" aria-label={t('list.rowsLabel')} value={model.rows === 'custom' ? 'custom' : model.rows} onChange={(event) => actions?.onRows?.(event.target.value as RowView)}>
      {model.rows === 'custom' && <option value="custom">{t('rows.custom')}</option>}
      {ROW_VIEWS.map((view) => (
        <option key={view} value={view}>
          {t(`rows.${view}`)}
        </option>
      ))}
    </Select>
  )

  // B-W2b-GB02 (G148): the tile counts the shipments that left without a DDT too (the "Shipped, not invoiced" view's rows).
  const noDdt = shipmentRowsOf(model)
  const oldest = (shipped && shipped.length > 0) || noDdt.length > 0 ? [...(shipped ?? []).map((row) => row.date), ...noDdt.map((row) => row.shippedOn)].sort()[0]! : null
  const tileValue = (key: (typeof TILES)[number]['key']): string => {
    if (key === 'shipped') return shipped ? String(shipped.length + noDdt.length) : '—'
    return model.tiles ? countText(model.tiles[key]) : '—'
  }
  const pressed = TILES.find((tile) => tile.rows !== null && tile.rows === model.rows)?.key ?? null

  // gh-b-34 (glitch hunt V03-P09#4, VS9): without invoices.view every read here is refused (the container asks nothing): the page says
  // so ONCE — no tiles of "—", no New ▾ / Invoice shipped goods, no two "Couldn't load …" with their Columns and Export.
  if (!model.can.viewInvoices) {
    return (
      <div className="fw-fin">
        <PageRefused />
      </div>
    )
  }

  return (
    <div className="fw-fin">
      <div className="fw-fin-head">
        <span className="fw-fin-status" role="status">
          {model.asOf ? t('list.updated', { time: formatTime(model.asOf, { locale }) }) : t('list.notYet')}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        <span className="fw-fin-actions">
          {/* B-W2b-417: New ▾ (credit note · debit note · deposit invoice). */}
          {depth?.newMenu}
          <Button size="sm" variant="primary" heldReason={!model.can.manageInvoices ? t('held.noManage') : shipped && shipped.length === 0 ? t('held.nothingShipped') : null} onClick={() => actions?.onDialog?.({ kind: 'fromDdts', ddtIds: [], partyId: null })} aria-keyshortcuts="c">
            <FilePlus2 size={14} aria-hidden /> {t('step.invoiceShipped')}
          </Button>
          {/* B-W2b-417: the band's ⋯ (design page.h more: Monthly invoice run, Stamp duty this quarter, Finance settings, Keyboard shortcuts). */}
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': w('more.aria') }}
            items={[
              ...(depth?.more ?? []),
              ...(OFFICE_PAGES.has('/finance/settings') ? [{ id: 'settings', label: w('more.settings'), href: `${model.prefix}/finance/settings` }] : []),
              { id: 'keys', label: w('more.keys'), onSelect: () => setHelp(true) },
            ]}
          />
        </span>
      </div>
      {/* B-W2b-417: the test-mode banner. */}
      {depth?.banner}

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

      {model.rejected.map((entry) => (
        <Banner
          key={entry.id}
          tone="danger"
          title={entry.deadline ? t(entry.overdue ? 'rejected.bannerOverdue' : 'rejected.banner', { number: entry.number ?? '—', customer: entry.partyName, date: day(entry.deadline) }) : t('rejected.bannerNoDate', { number: entry.number ?? '—', customer: entry.partyName })}
          action={
            <Button size="sm" asChild>
              <Link href={`${invoiceHref(entry.id)}?tab=sdi`}>{t('rejected.fixNow')}</Link>
            </Button>
          }
        />
      ))}

      <MetricStrip
        metrics={[
          ...TILES.map((tile) => ({
            label: t(`tile.${tile.key}`),
            value: tileValue(tile.key),
            hint: tile.key === 'shipped' && oldest ? t('tile.oldest', { count: Math.max(0, Math.round((Date.parse(`${model.today}T00:00:00Z`) - Date.parse(`${oldest}T00:00:00Z`)) / 86_400_000)) }) : tile.key === 'rejected' && (model.tiles?.rejected ?? 0) > 0 ? t('tile.fixIn5') : undefined,
            onClick:
              tile.rows === null
                ? () => {
                    if (model.shippedView === 'deferred') actions?.onShippedView?.('all')
                    document.getElementById('fw-fin-shipped')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                  }
                : () => actions?.onRows?.(model.rows === tile.rows ? 'all' : tile.rows),
            active: pressed === tile.key,
          })),
          // B-W2a-80 (design sec:tiles "Deferred invoices due by the 15th"): a saved filter on Shipped, not invoiced.
          {
            label: d('deferred.tile'),
            value: deferredMetric.value,
            hint: deferredMetric.hint ? d(deferredMetric.hint.key, deferredMetric.hint.params) : undefined,
            onClick: () => {
              actions?.onShippedView?.(model.shippedView === 'deferred' ? 'all' : 'deferred')
              document.getElementById('fw-fin-shipped')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
            },
            active: model.shippedView === 'deferred',
          },
        ]}
      />

      <section className="fw-fin-section" id="fw-fin-shipped" aria-labelledby="fw-fin-shipped-title">
        <div className="fw-fin-section-head">
          <h2 className="fw-fin-h2" id="fw-fin-shipped-title">
            {t('shipped.title')}
          </h2>
          <p className="fw-fin-hint">{t('shipped.explain')}</p>
        </div>
        <ListFrame<ShippedRow>
          label={t('shipped.title')}
          rows={shippedState ? [] : shipped}
          rowId={(row) => row.ddtId}
          columns={shippedColumns}
          count={shipped ? t('shipped.count', { count: shipped.length }) : '—'}
          tools={shippedTools}
          selection={{
            selected: shippedSelected,
            onChange: setShippedSelected,
            actions: (
              <Button size="sm" variant="primary" heldReason={createHeld} aria-label={d(bulk.key, bulk.params)} onClick={() => actions?.onDialog?.({ kind: 'fromDdts', ddtIds: pickedShipped.map((row) => row.ddtId), partyId: pickedShipped[0]?.partyId ?? null })}>
                <FilePlus2 size={13} aria-hidden /> <SelectionLabel>{d(bulk.key, bulk.params)}</SelectionLabel>
              </Button>
            ),
          }}
          isRowSelectable={(row) => {
            const held = ddtHeld(row)
            return held ? t(held.key) : null
          }}
          keys={ownKeys}
          onHelp={() => setHelp(true)}
          onOpen={(row) => (row.drafts[0] ? actions?.onOpen?.(row.drafts[0]) : actions?.onDialog?.({ kind: 'fromDdts', ddtIds: [row.ddtId], partyId: row.partyId }))}
          state={shippedState}
        />
      </section>

      {/* B-W2b-GB02 (G148) */}
      <ShippedWithoutDdt model={model} actions={actions} />

      <section className="fw-fin-section" aria-labelledby="fw-fin-all-title">
        <div className="fw-fin-section-head">
          <h2 className="fw-fin-h2" id="fw-fin-all-title">
            {t('list.title')}
          </h2>
        </div>
        <ListFrame<InvoiceRow>
          label={t('list.title')}
          rows={state ? [] : items}
          rowId={(row) => row.id}
          columns={columns}
          count={items ? t(model.list.more ? 'list.countMore' : 'list.count', { count: items.length }) : '—'}
          tools={rowsSelect}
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
          keys={ownKeys}
          onHelp={() => setHelp(true)}
          onOpen={(row) => actions?.onOpen?.(row.id)}
          state={state}
          focusRow={model.focusRow}
        />
      </section>

      {model.dialog?.kind === 'fromDdts' && <FromDdtsDialog model={model} actions={actions} shipped={shipped ?? []} />}
      {model.dialog?.kind === 'deferred' && (
        <DeferredDialog
          group={model.dialog.group}
          busy={model.busy}
          problem={model.dialogProblem}
          can={model.can}
          held={deferredHeld(model.dialog.group, shippedRowsOf({ ...model, shippedView: 'all' }) ?? [], model.can)}
          onCreate={() => model.dialog?.kind === 'deferred' && actions?.onCreateDeferred?.(model.dialog.group)}
          onClose={() => actions?.onDialog?.(null)}
        />
      )}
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

      {/* B-W2b-417: Monthly invoice run, Stamp duty this quarter, the debit note. */}
      {depth?.dialogs}

      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('list.keysTitle')} size="sm">
          <ul className="fw-fin-list">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <b>{entry.keys.join(' ')}</b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}

/** The types these DDTs may take together, the rule's first (one DDT in its 12 days: TD01; else one month's TD24). */
function allowedTypes(ddts: readonly ShippedRow[]): Array<'TD01' | 'TD24'> {
  if (ddts.length === 0) return []
  const monthLate = ddts[0]!.monthDeadline?.state === 'LATE'
  const allowed: Array<'TD01' | 'TD24'> = []
  if (ddts.length === 1 && (ddts[0]!.immediate.state !== 'LATE' || monthLate)) allowed.push('TD01')
  if (!monthLate) allowed.push('TD24')
  return suggestedType(ddts) === 'TD24' ? allowed.sort((a) => (a === 'TD24' ? -1 : 1)) : allowed
}

/**
 * "Invoice shipped goods" (design popup from-shipments): the customer, the DDTs chosen (one month), the type (preset by
 * the rule; the other while it is in time), what it bills and the deposit paid on its orders (the draft deducts every
 * issued deposit invoice of them). Create draft opens the record.
 */
function FromDdtsDialog({ model, actions, shipped }: { model: InvoicesListModel; actions?: InvoicesListActions; shipped: readonly ShippedRow[] }) {
  const t = useT('finance')
  const locale = useLocale()
  const start = model.dialog?.kind === 'fromDdts' ? model.dialog : null
  const customers = model.queue.value?.customers ?? []
  const [partyId, setPartyId] = useState<string>(start?.partyId ?? (customers.length === 1 ? customers[0]!.partyId : ''))
  const ofCustomer = shipped.filter((row) => row.partyId === partyId && ddtHeld(row) === null)
  const [picked, setPicked] = useState<string[]>(start?.ddtIds.length ? start.ddtIds : ofCustomer.length === 1 ? [ofCustomer[0]!.ddtId] : [])
  const chosen = ofCustomer.filter((row) => picked.includes(row.ddtId))
  const allowed = allowedTypes(chosen)
  const [docType, setDocType] = useState<'TD01' | 'TD24' | null>(model.draftType ?? null)
  const type = docType && allowed.includes(docType) ? docType : (allowed[0] ?? null)
  const wait = selectionHeld(chosen)
  const held = model.busy ? t('held.busy') : !partyId ? t('held.pickCustomer') : wait ? t(wait.key) : type === null ? t('held.lateEach') : null
  const value = chosen.reduce((sum, row) => sum + (row.valueAmount ?? 0), 0)
  const orders = [...new Map(chosen.flatMap((row) => row.orders.map((order) => [order.id, order] as const))).values()]
  const deposit = chosen.reduce((max, row) => Math.max(max, row.depositPaidAmount ?? 0), 0)
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const go = () => {
    if (type) actions?.onCreateFromDdts?.({ ddtIds: chosen.map((row) => row.ddtId), docType: type })
  }
  return (
    <DialogFrame title={t('fromDdts.title')} held={held} go={go} goLabel={model.busy ? t('common.working') : t('fromDdts.go')} onClose={() => actions?.onDialog?.(null)} problem={model.dialogProblem} size="lg">
      <p className="fw-fin-hint">{t('fromDdts.body')}</p>
      <Select
        size="sm"
        aria-label={t('fromDdts.customer')}
        value={partyId}
        onChange={(event) => {
          setPartyId(event.target.value)
          setPicked([])
        }}
      >
        <option value="">{t('fromDdts.pickCustomer')}</option>
        {customers.map((customer) => (
          <option key={`${customer.partyId}|${customer.companyId}`} value={customer.partyId}>
            {customer.legalName} · {t('fromDdts.ddtCount', { count: customer.ddts.length })}
          </option>
        ))}
      </Select>
      {partyId && (
        <fieldset className="fw-fin-choices">
          <legend className="fw-fin-legend">{t('fromDdts.ddts')}</legend>
          {ofCustomer.length === 0 ? (
            <p className="fw-fin-hint">{t('fromDdts.noneLeft')}</p>
          ) : (
            ofCustomer.map((row) => {
              const deadline = row.immediate.state !== 'LATE' || !row.monthDeadline ? row.immediate : row.monthDeadline
              const words = deadlineWords(deadline)
              return (
                <Checkbox
                  key={row.ddtId}
                  checked={picked.includes(row.ddtId)}
                  onChange={(event) => setPicked((current) => (event.target.checked ? [...current, row.ddtId] : current.filter((id) => id !== row.ddtId)))}
                  label={`${t('shipped.ddt', { number: row.number })} · ${day(row.date)} · ${t('shipped.pieces', { count: ddtLeft(row).toInvoice })} · ${t(words.key, words.params)}`}
                />
              )
            })
          )}
        </fieldset>
      )}
      {chosen.length > 0 && (
        <fieldset className="fw-fin-choices">
          <legend className="fw-fin-legend">{t('fromDdts.type')}</legend>
          {(['TD01', 'TD24'] as const).map((option) => (
            <RadioCard
              key={option}
              name="fw-fin-type"
              value={option}
              checked={type === option}
              selected={type === option}
              disabled={!allowed.includes(option)}
              onChange={() => setDocType(option)}
              title={`${t(`shipType.${option}`)} · ${option}`}
              description={allowed.includes(option) ? t(`fromDdts.typeWhy.${option}`) : t(option === 'TD01' ? 'fromDdts.td01Not' : 'fromDdts.td24Not')}
            />
          ))}
        </fieldset>
      )}
      {chosen.length > 0 && (
        <KeyValue
          dense
          labelCase="sentence"
          columns={2}
          items={[
            { label: t('fromDdts.orders'), value: orders.map((order) => order.number).join(', ') || '—' },
            ...(model.can.price ? [{ label: t('fromDdts.value'), value: money(value, 'EUR', locale), hint: t('fromDdts.valueHint') }] : []),
            ...(model.can.price ? [{ label: t('fromDdts.deposit'), value: deposit > 0 ? money(deposit, 'EUR', locale) : t('shipped.noDeposit'), hint: deposit > 0 ? t('fromDdts.depositHint') : undefined }] : []),
          ]}
        />
      )}
      {chosen.length > 1 && <Tag tone="info">{t('fromDdts.deferredNote')}</Tag>}
    </DialogFrame>
  )
}
