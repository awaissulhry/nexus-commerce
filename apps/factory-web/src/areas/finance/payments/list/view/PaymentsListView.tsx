'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CalendarCheck, Download, FileUp, History, Keyboard, Landmark, MoreHorizontal, Plus } from 'lucide-react'
import { Banner, EmptyState, Menu } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, FilterChip, Pill, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { PageRefused } from '../../../../../list-frame/ListRefused' // gh-b-34 (VS9)
import { listKeys, type ListKey } from '../../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { PaymentRow } from '../../../_shared/api'
import { dayInstant, isOwnReference, money, PLACED_TONE, placedLabel, placedStateOf } from '../../../_shared/model'
import { refundCount, refundHeld } from '../../refunds/model'
import { RefundDialog, RefundMoveDialog } from '../../refunds/view/RefundDialogs'
import { RefundsList } from '../../refunds/view/RefundsList'
import { PAYMENT_ROWS_VIEWS, type PaymentRowsView, type PaymentsListActions, type PaymentsListModel } from '../list-model'
// B-W2b-425: the rows "Not placed on an invoice" and "Ri.Ba. unpaid", the ⋯ Ri.Ba. batch.
import { PAY_DEPTH } from '../../riba/depth'
import { RibaUnpaidList } from '../../riba/unpaid/view/RibaUnpaidList'
import { NotPlacedList } from '../../write-off/view/NotPlacedList'
// N33: the filter bar.
import { PAYMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { listFilter } from '../../../../../list-frame/filters/model'
import { KeyText } from '../../../../../lib/keys/keys'
import '../../../_shared/finance.css'

export type { PaymentsListActions, PaymentsListModel } from '../list-model'

/**
 * SCR-082 — Finance › Money › Came in: how the money stands (the shared top), then what is shown (all, no place yet, to give back), then
 * every payment — the day it arrived, the customer, the method, the amount, the bank reference (unique: a transfer counts
 * once), where it is placed (chips: a deposit, an invoice), what is left, its state — on the shared list frame (select-all,
 * shift range, x; Export N; keys only in the footer's info icon). "Money came in…" opens the one window for it
 * (money/came-in); a payment is taken back whole from the menu of its row. Money only with the price grain.
 */
export function PaymentsListView({ model, actions, riba, top, windows }: { /** The top of Money (its container). */ top?: ReactNode; /** The windows of the page: money that came in, a payment taken back. */ windows?: ReactNode; model: PaymentsListModel; actions?: PaymentsListActions; /** B-W2b-425: the Ri.Ba. batch dialog (its container, or a design case's view). */ riba?: ReactNode }) {
  return (
    <WithMessages namespaces={['finance', 'finance-money', 'finance-daily', PAY_DEPTH, 'lists']}>
      <PaymentsList model={model} actions={actions} riba={riba} top={top} windows={windows} />
    </WithMessages>
  )
}

function PaymentsList({ model, actions, riba, top, windows }: { model: PaymentsListModel; actions?: PaymentsListActions; riba?: ReactNode; top?: ReactNode; windows?: ReactNode }) {
  const m = useT('finance-money')
  const t = useT('finance')
  const d = useT('finance-daily')
  const p = useT(PAY_DEPTH)
  const s = useScopedT('finance')
  const lists = useT('lists')
  const locale = useLocale()
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const items = model.list.items
  const rowsKey = items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const recordHeld = !model.can.recordPayments ? t('held.noRecord') : !model.companyId ? t('held.noCompany') : null

  // c: Record payment (the design's key) — never while typing or inside a dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || help) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === 'c' && !recordHeld) {
        event.preventDefault()
        actions?.onCameIn?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('payments.keyRecord') }]

  const columns = useMemo<ColDef<PaymentRow>[]>(() => {
    const href = (row: PaymentRow) => `${model.prefix}/finance/payments/${row.id}`
    const DateCell = ({ data }: ICellRendererParams<PaymentRow>) =>
      data ? (
        <span className="fw-fin-cell">
          <Link className="fw-fin-link" href={href(data)}>
            {day(data.receivedOn)}
          </Link>
          <span className="fw-fin-cell-sub">{t(`payments.method.${data.method}`)}</span>
        </span>
      ) : null
    const CustomerCell = ({ data }: ICellRendererParams<PaymentRow>) => (data ? <span className="fw-fin-ellipsis">{data.partyName}</span> : null)
    const RefCell = ({ data }: ICellRendererParams<PaymentRow>) => (data ? <span className="fw-fin-code">{isOwnReference(data.externalRef) ? '—' : data.externalRef}</span> : null)
    const AmountCell = ({ data }: ICellRendererParams<PaymentRow>) => (data ? <span className="fw-fin-num">{money(data.amount, data.currency, locale)}</span> : null)
    const LeftCell = ({ data }: ICellRendererParams<PaymentRow>) => (data ? <span className="fw-fin-num">{data.status === 'VOIDED' ? '—' : money(data.unallocated, data.currency, locale)}</span> : null)
    const PlacedCell = ({ data }: ICellRendererParams<PaymentRow>) =>
      data ? (
        data.placedOn.length === 0 ? (
          <span>{t(data.status === 'VOIDED' ? 'payments.voided' : 'payments.nothingPlaced')}</span>
        ) : (
          <span className="fw-fin-chips">
            {data.placedOn.map((entry) => {
              const label = placedLabel(entry)
              return entry.target === 'INVOICE' ? (
                <Link key={entry.targetId} className="fw-fin-link" href={`${model.prefix}/finance/invoices/${entry.targetId}`}>
                  <Tag tone="info">{t(label.key, label.params)}</Tag>
                </Link>
              ) : (
                <Tag key={entry.targetId} tone="neutral">
                  {t(label.key, label.params)}
                </Tag>
              )
            })}
          </span>
        )
      ) : null
    const StateCell = ({ data }: ICellRendererParams<PaymentRow>) => {
      if (!data) return null
      const state = placedStateOf(data)
      return state ? <Pill tone={PLACED_TONE[state]}>{t(`placed.${state}`)}</Pill> : <span>{t(`paymentStatus.${data.status}`)}</span>
    }
    return [
      { colId: 'date', headerName: t('col.receivedOn'), field: 'receivedOn', minWidth: 120, flex: 0.8, cellRenderer: DateCell },
      { colId: 'customer', headerName: t('col.customer'), field: 'partyName', minWidth: 160, flex: 1.3, cellRenderer: CustomerCell },
      { colId: 'ref', headerName: t('col.reference'), field: 'externalRef', minWidth: 150, flex: 1, cellRenderer: RefCell },
      ...(model.can.price ? [{ colId: 'amount', headerName: t('col.amount'), minWidth: 110, flex: 0.8, type: 'rightAligned', cellRenderer: AmountCell }] : []),
      { colId: 'placed', headerName: t('col.placedOn'), minWidth: 200, flex: 1.6, cellRenderer: PlacedCell },
      ...(model.can.price ? [{ colId: 'left', headerName: t('col.notPlaced'), minWidth: 110, flex: 0.8, type: 'rightAligned', cellRenderer: LeftCell }] : []),
      { colId: 'state', headerName: t('col.state'), minWidth: 156, flex: 0.8, cellRenderer: StateCell },
      actionsColumn<PaymentRow>({
        items: (data) => [
          { id: 'open', label: t('list.open'), href: href(data) },
          { id: 'tab', label: t('list.openNewTab'), href: href(data), target: '_blank' },
          ...(data.status === 'RECEIVED' && model.can.voidPayments && model.can.recordPayments ? [{ id: 'back', label: m('back.menu'), onSelect: () => actions?.onTakeBack?.(data) }] : []),
        ],
        menuLabel: (data) => t('payments.rowMenu', { reference: data.externalRef }),
      }),
    ]
  }, [t, m, locale, model.prefix, model.can])

  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const state = model.list.problem ? (
    <EmptyState title={t('payments.failed')} description={t(model.list.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 && !model.filter /* N33: the frame says that no row has these filters */ ? (
    <EmptyState
      title={t('payments.empty.title')}
      description={t('payments.empty.body')}
      action={
        <span className="fw-fin-inline">
          <Button size="sm" heldReason={recordHeld} onClick={() => actions?.onCameIn?.()}>
            {m('in.open')}
          </Button>
          {/* A company that begins here: what customers owed before. */}
          {model.can.recordPayments && <Link className="fw-fin-link" href={`${model.prefix}/finance/payments/first-day`}>{m('more.firstDay')}</Link>}
        </span>
      }
    />
  ) : undefined

  // What the list shows: every payment, or only what waits. Ri.Ba. stands here only when one came back.
  const waits: Record<PaymentRowsView, number | null> = { all: null, notPlaced: model.notPlaced?.tile?.count ?? null, refunds: refundCount(model.openRefunds ?? null), ribaUnpaid: model.ribaUnpaid?.tile?.count ?? null }
  const rowsSelect = (
    <span className="fw-fin-inline" role="group" aria-label={m('list.show')}>
      {PAYMENT_ROWS_VIEWS.filter((view) => view !== 'ribaUnpaid' || model.rows === view || (waits[view] ?? 0) > 0).map((view) => (
        <FilterChip key={view} pressed={model.rows === view} onClick={() => actions?.onRows?.(view)}>
          {[m(`list.${view === 'ribaUnpaid' ? 'riba' : view}`), waits[view]].filter((part) => part !== null).join(' · ')}
        </FilterChip>
      ))}
    </span>
  )
  // B-W2a-80: the band's Refund (design page.h: secondary).
  const refundCan = model.refundCan ?? { view: model.can.viewPayments, refund: false, void: model.can.voidPayments, price: model.can.price }
  const refundWait = refundHeld(refundCan, model.live === 'offline')

  // gh-b-34 (glitch hunt V03-P13#1, VS9): without payments.view the list and the tiles are refused (the container asks nothing): the
  // page says so ONCE — no tiles of "—", no Refund… / Record payment, no "Couldn't load the payments" under the list's tools.
  if (!model.can.viewPayments) {
    return (
      <div className="fw-fin">
        <PageRefused />
      </div>
    )
  }

  return (
    <div className="fw-fin">
      {top}
      <div className="fw-fin-head">
        <span className="fw-fin-status" role="status">
          {model.asOf ? t('list.updated', { time: formatTime(model.asOf, { locale }) }) : t('list.notYet')}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        <span className="fw-fin-actions">
          {model.can.viewBank && (
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/finance/bank?import=1`}>
                <FileUp size={14} aria-hidden /> {m('list.bankFile')}
              </Link>
            </Button>
          )}
          <Button size="sm" heldReason={refundWait ? d(refundWait.key, refundWait.params) : null} onClick={() => actions?.onOpenRefund?.(null)}>
            {d('refund.open')}
          </Button>
          <Button size="sm" variant="primary" heldReason={recordHeld} onClick={() => actions?.onCameIn?.()} aria-keyshortcuts="c">
            <Plus size={14} aria-hidden /> {m('in.open')}
          </Button>
          {/* B-W2b-425: the band's ⋯ (design page.h more: Ri.Ba. batch, Keyboard shortcuts). */}
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': p('band.more') }}
            items={[
              { id: 'riba', icon: <Landmark size={14} aria-hidden />, label: p('band.riba'), disabled: !!model.ribaHeld, description: model.ribaHeld ? s(model.ribaHeld) : undefined, onSelect: () => actions?.onRiba?.() },
              ...(model.closeMonth ? [{ id: 'month', icon: <CalendarCheck size={14} aria-hidden />, label: m('more.month'), href: `${model.prefix}/finance/accounting?lock=1` }] : []),
              ...(model.can.recordPayments ? [{ id: 'first', icon: <History size={14} aria-hidden />, label: m('more.firstDay'), description: m('more.firstDayNote'), href: `${model.prefix}/finance/payments/first-day` }] : []),
              { id: 'keys', icon: <Keyboard size={14} aria-hidden />, label: p('band.keys'), onSelect: () => setHelp(true) },
            ]}
          />
        </span>
      </div>

      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={s(model.notice.words.key, model.notice.words.params)}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('common.dismiss')}
              </Button>
            ) : undefined
          }
        />
      )}


      {model.rows === 'refunds' && model.refunds && (
        <RefundsList
          model={model.refunds}
          tools={rowsSelect}
          keys={ownKeys}
          onHelp={() => setHelp(true)}
          actions={{
            onRows: actions?.onRefundRows,
            onFilter: actions?.onRefundFilter,
            onMore: actions?.onRefundMore,
            onRetry: actions?.onRetryRefunds,
            onRefund: (note) => actions?.onOpenRefund?.(note),
            onMove: actions?.onMoveRefund,
            onExport: actions?.onExportRefunds,
          }}
        />
      )}
      {/* B-W2b-425: Rows ▾ Not placed / Ri.Ba. unpaid. */}
      {model.rows === 'notPlaced' && model.notPlaced && <NotPlacedList model={model.notPlaced} actions={actions?.notPlaced} tools={rowsSelect} keys={ownKeys} onHelp={() => setHelp(true)} />}
      {model.rows === 'ribaUnpaid' && model.ribaUnpaid && <RibaUnpaidList model={model.ribaUnpaid} actions={actions?.ribaUnpaid} tools={rowsSelect} keys={ownKeys} onHelp={() => setHelp(true)} />}
      {model.rows !== 'refunds' && model.rows !== 'notPlaced' && model.rows !== 'ribaUnpaid' && (
      <ListFrame<PaymentRow>
        label={t('payments.title')}
        rows={state ? [] : items}
        rowId={(row) => row.id}
        columns={columns}
        count={items ? t(model.list.more ? 'payments.countMore' : 'payments.count', { count: items.length }) : '—'}
        tools={rowsSelect}
        filter={listFilter(PAYMENT_FILTERS, {
          term: model.filter ?? '',
          onTerm: (term) => actions?.onFilter?.(term),
          words: { method: (value) => t(`payments.method.${value}`), status: (value) => t(`paymentStatus.${value}`) },
        })}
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
      />
      )}

      {windows}
      {riba}
      {model.refundDialog && <RefundDialog model={model.refundDialog} onRecord={(target, draft) => actions?.onRecordRefund?.(target, draft)} onRetry={() => actions?.onRetryRefunds?.()} onClose={() => actions?.onCloseRefund?.()} />}
      {model.refundMove && (
        <RefundMoveDialog
          key={`${model.refundMove.refund.id}-${model.refundMove.move}`}
          refund={model.refundMove.refund}
          move={model.refundMove.move}
          can={refundCan}
          today={model.today}
          busy={model.refundMove.busy}
          problem={model.refundMove.problem}
          start={model.refundMove.start}
          onMove={(input) => actions?.onDoMove?.(input)}
          onClose={() => actions?.onCloseMove?.()}
        />
      )}

      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('list.keysTitle')} size="sm">
          <ul className="fw-fin-list">
            {listKeys(ownKeys, true).map((entry) => (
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
