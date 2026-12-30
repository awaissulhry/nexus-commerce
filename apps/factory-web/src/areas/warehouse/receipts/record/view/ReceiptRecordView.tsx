'use client'

import { useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Download, FileX, PackageX, ShieldOff, XCircle } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { REVERSAL_OTHER_CUSTOMER, REVERSAL_OTHER_SITE } from '@nexus/factory-domain/inventory/receipts/rules' // FR-1c (the brand wall)
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { formatDate, formatDateTime, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { dayAt, money, quantity } from '../../../../_shared/buying/model'
import type { LotWithHides, Receipt, ReceiptHide, ReceiptLine, ReceiptLot } from '../../api'
import { DAILY_TABS, isWideReceiptTab, RECEIPT_TABS, RECEIPT_TONE, reversalMoves, type ReceiptRecordActions, type ReceiptRecordModel, type ReceiptTab } from '../../model'
import { blankDiscrepancy, NAMESPACE as DAILY, takesDiscrepancies } from '../../daily-model'
import { DailyDialogs } from './DailyDialogs'
import { DailyNoticeBanner, DiscrepanciesTab, DiscrepancyDetail, DocumentsTab } from './DailyTabs'
// B-W2b-300: the reception report and goods without a PO (their own folder; the record mounts the slot).
import type { ReceiptDepthSlot } from '../../reception/useReceiptDepth'
import { NAMESPACE as DEPTH } from '../../reception/model'
// ---- B-TH-264: the receipt on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'
import { counted } from '@nexus/factory-domain/product/units/words'
import '../../../../_shared/buying/buying.css'
import { OwnLots } from './OwnLots'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['rc.notice.reversed']

export type { ReceiptRecordActions, ReceiptRecordModel } from '../../model'

export const LOT_TONE = { QUARANTINE: 'warning', RELEASED: 'success', BLOCKED: 'danger', REJECTED: 'danger' } as const
const CR_VI_TONE = { NOT_REQUIRED: 'neutral', PENDING: 'warning', PASS: 'success', FAIL: 'danger' } as const

/**
 * SCR-063 — a goods receipt (design warehouse.receipts "Record: Receipt"), on RecordFrame (B-TH-264; threads plan O-WH-REC, the rule
 * of picture 38, the tabs of picture 39): the band in the shell's band row (‹ Receipts, "<number> · <supplier> · <PO>", ONE pill — the
 * state —, the supplier's DDT, site and goods-in location, when it came; Reverse receipt… while posted; ⋯ Reverse, the order, the
 * claims, the discrepancies, Copy, the reception report), the Thread button (⌘J) and the docked thread beside every tab (40 %; one
 * third on Lines and Lots & hides under 1600 px): the receipt's ONE thread with its supplier, Activity's tools in its "⋯" (R-ACT),
 * its files in the Files view. Tabs 5 → 4: Lines (what came against which order line, with the difference against the order and its
 * tolerance; values with the cost grain), Lots & hides (SCR-062 the lots with their quality state, chromium VI and why they wait;
 * SCR-061 every hide one by one on the list frame, with what lies of it now), Documents check (the DDT photo; "Request from supplier"
 * writes its mail in the docked thread, where the answer arrives), Discrepancies. ONE notice in the body column, the most serious
 * first, the rest behind "N more notices". Reverse: only while its stock is untouched — else held with what used it, in words — with
 * the reason; nothing is deleted.
 */
export function ReceiptRecordView({ model, actions, thread, depth, alone }: { model: ReceiptRecordModel; actions?: ReceiptRecordActions; thread?: ReactNode; depth?: ReceiptDepthSlot; /** What they may do about their own goods that nobody else may release (lib/alone). */ alone?: ReactNode }) {
  return (
    <WithMessages namespaces={['buying', 'lists', 'records', DAILY, 'photo-kit', /* B-W2b-300 */ DEPTH]}>
      <ReceiptRecord model={model} actions={actions} thread={thread} depth={depth} alone={alone} />
    </WithMessages>
  )
}

function ReceiptRecord({ model, actions, thread, depth, alone }: { model: ReceiptRecordModel; actions?: ReceiptRecordActions; thread?: ReactNode; depth?: ReceiptDepthSlot; /** What they may do about their own goods that nobody else may release (lib/alone). */ alone?: ReactNode }) {
  const t = useT('buying')
  const listHref = `${model.prefix}/warehouse/receipts`
  const loaded = model.receipt
  if (loaded.status !== 'ready') {
    return (
      <RecordFrame
        recordType="GoodsReceipt"
        personId={model.personId ?? null}
        // owr-b-6a (D12): the states before the read draw the same design band (no jump once the receipt is read).
        band={{ back: <Link href={listHref}>{t('rc.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('rc.record.title'), moreLabel: t('record.more'), design: true }}
        thread={null}
        threadLabel={t('rc.record.dockLabel')}
      >
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-by-hint" role="status">
              <Spinner size={14} /> {t('rc.record.loading')}
            </p>
            <div className="fw-by-stack">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} height={22} />
              ))}
            </div>
          </Card>
        ) : (
          <Card padded>
            <EmptyState
              icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
              title={t(`record.${loaded.status}.title`)}
              description={loaded.status === 'error' ? t(loaded.problem) : t(`rc.record.${loaded.status}`)}
              action={
                loaded.status === 'error' ? (
                  <Button size="sm" onClick={() => actions?.onRetry?.()}>
                    {t('common.retry')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link href={listHref}>{t('rc.record.backToList')}</Link>
                  </Button>
                )
              }
            />
          </Card>
        )}
      </RecordFrame>
    )
  }
  return <ReadyReceipt receipt={loaded.value} model={model} actions={actions} thread={thread} depth={depth} alone={alone} />
}

function ReadyReceipt({ receipt, model, actions, thread, depth, alone }: { receipt: Receipt; model: ReceiptRecordModel; actions?: ReceiptRecordActions; thread?: ReactNode; depth?: ReceiptDepthSlot; alone?: ReactNode }) {
  const t = useT('buying')
  const td = useT(DAILY)
  const daily = model.daily ?? null
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const href = `${model.prefix}/warehouse/receipts/${receipt.id}`

  const reverseHeld = !model.can.reverse ? t('held.noReverse') : receipt.status !== 'POSTED' ? t('rc.reverse.notPosted') : receipt.reversal && !receipt.reversal.possible ? t('rc.reverse.used') : null
  // B-W2a-63: Documents check and Discrepancies are drawn only with the W2a parts (a design case of the W1 tabs has none).
  const shownTabs = RECEIPT_TABS.filter((tab) => daily || !DAILY_TABS.includes(tab))
  const tabs: TabItem[] = shownTabs.map((tab: ReceiptTab) => ({
    id: tab,
    href: `${href}?tab=${tab}`,
    label: tab === 'discrepancies' ? (
      receipt.discrepancies.open > 0 ? (
        <span className="fw-by-tablabel">
          {td('tab.discrepancies')}
          <span className="fw-by-dot" aria-label={td('tab.open', { count: receipt.discrepancies.open })} role="img" />
        </span>
      ) : (
        td('tab.discrepancies')
      )
    ) : tab === 'documents' ? (
      td('tab.documents')
    ) : tab === 'lots' && receipt.summary.lotsInQuarantine > 0 ? (
      <span className="fw-by-tablabel">
        {t(`rc.tab.${tab}`)}
        <span className="fw-by-dot" aria-label={t('rc.tab.waiting', { count: receipt.summary.lotsInQuarantine })} role="img" />
      </span>
    ) : (
      t(`rc.tab.${tab}`)
    ),
    count: tab === 'lines' ? receipt.lines.length : tab === 'lots' ? receipt.summary.lots : tab === 'discrepancies' ? receipt.discrepancies.count : null,
  }))
  const more: MenuItemDef[] = [
    { id: 'reverse', label: t('rc.reverse.menu'), tone: 'danger' as const, disabled: reverseHeld !== null, description: reverseHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'reverse', reason: '' }) },
    ...(receipt.purchaseOrder ? [{ id: 'po', label: t('rc.openOrder', { number: receipt.purchaseOrder.number }), href: `${model.prefix}/purchasing/orders/${receipt.purchaseOrder.id}` }] : []),
    // B-W2a-63 (design page.conn "Supplier claims (purchasing.claims, W2a)"): the claims about this receipt, every state.
    ...(daily?.can.claimsView ? [{ id: 'claims', label: td('band.claims'), href: `${model.prefix}/purchasing/claims?receipt=${encodeURIComponent(receipt.id)}` }] : []),
    ...(daily ? [{ id: 'discrepancies', label: td('band.discrepancies'), href: `${href}?tab=discrepancies` }] : []),
    { id: 'copy', label: t('rc.record.copyNumber'), onSelect: () => void navigator.clipboard?.writeText(receipt.number).catch(() => undefined) },
    // B-W2b-300 (design pop:rc-reception, "Receipt ⋯"): the reception report.
    ...(depth?.more ?? []),
  ]

  return (
    <RecordFrame
      recordType="GoodsReceipt"
      personId={model.personId ?? null}
      threadLabel={t('rc.record.dockLabel')}
      thread={thread ?? null}
      defaultWidth={isWideReceiptTab(model.tab) ? 'grid' : undefined /* F-SA-263 */}
      record={thread ? { type: 'GoodsReceipt', id: receipt.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
      band={{
        back: <Link href={`${model.prefix}/warehouse/receipts`}>{t('rc.back')}</Link>,
        // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Receipts · the number · "supplier · PO" in plain words · ONE pill ·
        // the chips (outlined in their own tone) · no main (R6: the Reverse button was the ⋯'s own `reverse` line again; it just goes) ·
        // ⋯ (Reverse… first, the PO, claims, discrepancies, Copy, the reception report, the shell's Print INSIDE it, Keyboard). No Live.
        title: <span className="fw-by-title">{receipt.number}</span>,
        ref: [receipt.supplier.name, receipt.purchaseOrder?.number].filter(Boolean).join(' · '),
        status: <Pill tone={RECEIPT_TONE[receipt.status]} className={chipClassOf(RECEIPT_TONE[receipt.status])}>{t(`rcStatus.${receipt.status}`)}</Pill>,
        // owr-b-22b (B2/B3): ONE status + its state flag — "No supplier DDT" only while the paper is missing. The DDT number, the site ·
        // place and the time received left the band for the Lines tab's facts (LinesTab, "Supplier DDT" · "Site" · "Received at").
        meta: receipt.supplierDdtNumber ? undefined : <Tag tone="warning" className={chipClassOf('warning')}>{t('rc.noDdt')}</Tag>,
        more,
        moreLabel: t('record.more'),
        design: true, // owr-b-6a
      }}
    >
      <Tabs ariaLabel={t('rc.record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />

      {/* B-TH-264: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
      <RecordNotices>
        {model.notice && (
          <ActLine
            said={model.notice}
            tone={model.notice.tone}
            title={t(model.notice.words.key, model.notice.words.params)}
            onSaid={staysOpen(STAYS, model.notice.words) ? undefined : actions?.onDismissNotice}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
                {t('common.dismiss')}
              </Button>
            }
          />
        )}
        {daily && <DailyNoticeBanner daily={daily} actions={actions?.daily} />}
        {/* B-W2b-300: goods without a PO, while they wait (or what became of them); B-W2b-382: a receipt that waits for a yes. */}
        {depth?.banner}
        {receipt.status === 'REVERSED' && <Banner tone="danger" title={t('rc.record.reversed', { time: receipt.reversedAt ? formatDateTime(receipt.reversedAt, place) : '—' })}>{receipt.reversalReason}</Banner>}
        {model.changed && (
          <Banner
            tone="info"
            title={t('record.changed', { time: formatTime(model.changed.at, place) })}
            action={
              <Button size="sm" onClick={() => actions?.onReload?.()}>
                {t('record.reload')}
              </Button>
            }
          />
        )}
        {receipt.status === 'POSTED' && <Banner tone="info" title={t('rc.record.posted', { time: receipt.postedAt ? formatDateTime(receipt.postedAt, place) : '—' })} />}
      </RecordNotices>
      {receipt.ownLots && <OwnLots own={receipt.ownLots} prefix={model.prefix} alone={alone} />}

      <div className="fw-by-main">
        {model.tab === 'lines' && <LinesTab receipt={receipt} model={model} actions={actions} />}
        {model.tab === 'lots' && <LotsTab receipt={receipt} model={model} actions={actions} />}
        {model.tab === 'documents' && daily && <DocumentsTab receipt={receipt} lots={model.lots.value} daily={daily} actions={actions?.daily} prefix={model.prefix} timeZone={model.timeZone} />}
        {model.tab === 'discrepancies' && daily && <DiscrepanciesTab receipt={receipt} daily={daily} actions={actions?.daily} prefix={model.prefix} timeZone={model.timeZone} />}
      </div>

      {model.dialog?.kind === 'reverse' && <ReverseDialog receipt={receipt} model={model} actions={actions} />}
      {daily && daily.open && !daily.dialog && <DiscrepancyDetail receipt={receipt} daily={daily} actions={actions?.daily} prefix={model.prefix} timeZone={model.timeZone} />}
      {daily && <DailyDialogs receipt={receipt} daily={daily} actions={actions?.daily} timeZone={model.timeZone} />}
      {/* B-W2b-300 */}
      {depth?.dialogs}
    </RecordFrame>
  )
}

function LinesTab({ receipt, model, actions }: { receipt: Receipt; model: ReceiptRecordModel; actions?: ReceiptRecordActions }) {
  const t = useT('buying')
  const td = useT(DAILY)
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone } // owr-b-22b (B3)
  const columns = useMemo<ColDef<ReceiptLine>[]>(() => {
    const MaterialCell = ({ data }: ICellRendererParams<ReceiptLine>) =>
      data ? (
        <span className="fw-by-cell fw-by-grow">
          <span className="fw-by-wrap">
            {data.item.code} · {data.item.name}
          </span>
          <span className="fw-by-cell-sub">{[data.colour ? `${data.colour.code} ${data.colour.name}` : null, data.orderLine ? t('rc.lineSeq', { seq: data.orderLine.seq }) : t('rc.noOrderLine')].filter(Boolean).join(' · ')}</span>
        </span>
      ) : null
    const QuantityCell = ({ data }: ICellRendererParams<ReceiptLine>) =>
      data ? (
        <span className="fw-by-cell">
          <span className="fw-by-num">
            {counted(quantity(data.quantity, locale), t(`uom.${data.uom}`))}
          </span>
          <span className="fw-by-cell-sub">{[data.uom !== data.item.baseUom ? `${counted(quantity(data.baseQuantity, locale), t(`uom.${data.item.baseUom}`))}` : null, data.hideCount ? t('rc.hides', { count: data.hideCount }) : null].filter(Boolean).join(' · ')}</span>
        </span>
      ) : null
    const DiffCell = ({ data }: ICellRendererParams<ReceiptLine>) => {
      if (!data?.difference) return <span className="fw-by-cell-sub">—</span>
      const diff = data.difference
      const unit = t(`uom.${data.item.baseUom}`)
      return (
        <span className="fw-by-cell">
          <span>
            <Pill tone={diff.kind === 'OVER' ? 'danger' : diff.kind === 'SHORT' ? 'warning' : 'success'}>{t(`rc.diff.${diff.kind}`)}</Pill>
          </span>
          <span className="fw-by-cell-sub">{t(`rc.diffWords.${diff.kind}`, { after: quantity(diff.after, locale), expected: quantity(diff.expected, locale), open: quantity(diff.open, locale), more: quantity(diff.difference, locale), upTo: quantity(diff.upTo, locale), unit })}</span>
        </span>
      )
    }
    const LotsCell = ({ data }: ICellRendererParams<ReceiptLine>) => (data ? <span className="fw-by-ellipsis">{data.lots.map((lot) => lot.code).join(' · ') || '—'}</span> : null)
    const ValueCell = ({ data }: ICellRendererParams<ReceiptLine>) => (data ? <span className="fw-by-num">{data.value ? money(data.value.valueAmount, data.value.currency, locale) : '—'}</span> : null)
    // B-W2a-63 (design pop rc-disc-new, opened from "a line ⋯"): a discrepancy about this line.
    const daily = model.daily
    return [
      { colId: 'seq', headerName: t('po.col.seq'), field: 'seq', minWidth: 58, maxWidth: 70, type: 'rightAligned' },
      // owr-s5-gh-visual-1 (V12-P17): the material was cut ("SEED-LIN-W39 · Seed brand's own l…") while "Against the order" and
      // Note had room: the material takes the larger share of the free room (flex 1.6 → 2.4, "Against the order" 1.8 → 1.2, its
      // 260 floor kept for a difference's sentence), and on a narrow card it wraps and the row grows (AG autoHeight).
      { colId: 'material', headerName: t('rc.col.material'), minWidth: 220, flex: 2.4, autoHeight: true, cellRenderer: MaterialCell },
      { colId: 'quantity', headerName: t('rc.col.received'), minWidth: 150, flex: 1, cellRenderer: QuantityCell },
      { colId: 'difference', headerName: t('rc.col.difference'), minWidth: 260, flex: 1.2, cellRenderer: DiffCell },
      { colId: 'lots', headerName: t('rc.col.lots'), minWidth: 150, flex: 1, cellRenderer: LotsCell },
      { colId: 'note', headerName: t('rc.col.note'), field: 'note', minWidth: 150, flex: 1, tooltipField: 'note' },
      ...(model.can.cost ? [{ colId: 'value', headerName: t('rc.col.value'), minWidth: 110, flex: 0.7, type: 'rightAligned', cellRenderer: ValueCell } satisfies ColDef<ReceiptLine>] : []),
      ...(daily
        ? [
            actionsColumn<ReceiptLine>({
              items: (data) => [{ id: 'discrepancy', label: td('lines.newDiscrepancy'), disabled: !daily.can.manage || !takesDiscrepancies(receipt), onSelect: () => actions?.daily?.onDialog?.({ kind: 'discrepancy', draft: { ...blankDiscrepancy(data.id), uom: data.item.baseUom } }) }],
              menuLabel: (data) => td('lines.rowMenu', { seq: data.seq }),
            }),
          ]
        : []),
    ]
  }, [t, td, locale, model.can.cost, model.daily, receipt, actions])

  return (
    <div className="fw-by-stack">
      <Card padded>
        <KeyValue
          dense
          columns={3}
          labelCase="sentence"
          items={[
            // owr-b-22b (B3): the receipt's facts that left the band — its supplier DDT (or none), where it came in, when.
            { label: t('rc.col.ddt'), value: receipt.supplierDdtNumber ? t('rc.ddt', { number: receipt.supplierDdtNumber, date: receipt.supplierDdtDate ? formatDate(dayAt(receipt.supplierDdtDate), place) : '—' }) : t('rc.noDdt') },
            { label: t('po.col.site'), value: [`${receipt.site.code} · ${receipt.site.name}`, receipt.location ? t('rc.record.at', { location: receipt.location.code }) : null].filter(Boolean).join(' · ') },
            { label: t('rc.col.receivedAt'), value: formatDateTime(receipt.receivedAt, place) },
            { label: t('rc.summary.quantity'), value: receipt.summary.quantities.map((entry) => `${counted(quantity(entry.baseQuantity, locale), t(`uom.${entry.uom}`))}`).join(' · ') || '—' },
            { label: t('rc.summary.hides'), value: String(receipt.summary.hides) },
            { label: t('rc.summary.lots'), value: t('rc.lotsReleased', { released: receipt.summary.lotsReleased, count: receipt.summary.lots }), hint: receipt.summary.lotsInQuarantine > 0 ? t('rc.summary.waiting', { count: receipt.summary.lotsInQuarantine }) : undefined },
            ...(receipt.purchaseOrder ? [{ label: t('rc.summary.order'), value: <Link className="fw-by-link" href={`${model.prefix}/purchasing/orders/${receipt.purchaseOrder.id}`}>{`${receipt.purchaseOrder.number} · ${t(`poStatus.${receipt.purchaseOrder.status}`)}`}</Link> }] : []),
            ...(receipt.note ? [{ label: t('rc.summary.note'), value: receipt.note }] : []),
            ...(model.can.cost && receipt.value ? [{ label: t('rc.summary.value'), value: money(receipt.value.valueAmount, receipt.value.currency, locale) }] : []),
            // B-W2a-63 (design page.conn "Supplier invoice match (finance.payables, W2a)"): the three-way match is made
            // in Finance › Supplier invoices (B-W2a-62); that page is not built yet, so this says where it will be.
            ...(model.daily ? [{ label: td('lines.invoice'), value: td('lines.invoiceWhere') }] : []),
            ...(model.daily && receipt.discrepancies.count > 0 ? [{ label: td('lines.discrepancies'), value: <Link className="fw-by-link" href={`${model.prefix}/warehouse/receipts/${receipt.id}?tab=discrepancies`}>{td('lines.discrepanciesValue', { count: receipt.discrepancies.count, open: receipt.discrepancies.open })}</Link> }] : []),
          ]}
        />
      </Card>
      {model.notes && model.notes.length > 0 && (
        <Banner tone="info" title={t('rc.result.notes')}>
          <ul className="fw-by-list">
            {model.notes.map((note, index) => (
              <li key={`${note.code}-${index}`}>{t(`rc.note.${note.code}`, { seq: note.seq ?? '—' })}</li>
            ))}
          </ul>
        </Banner>
      )}
      <ListFrame<ReceiptLine> label={t('rc.record.linesLabel')} rows={receipt.lines} rowId={(line) => line.id} columns={columns} count={t('rc.record.linesCount', { count: receipt.lines.length })} />
    </div>
  )
}

/** A lot's quality in words: released, rejected, blocked, or why it waits (its holds: Cr VI test, PPE certificate, the receiver's hold). */
export function lotWords(lot: ReceiptLot, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (lot.qualityStatus === 'RELEASED') return t('rc.lot.released')
  if (lot.qualityStatus === 'REJECTED') return t('rc.lot.rejected')
  if (lot.qualityStatus === 'BLOCKED') return t('rc.lot.blocked')
  const why = lot.holds.map((hold) => (hold === 'CR_VI_TEST' ? (lot.crViStatus === 'FAIL' ? t('rc.hold.crViFailed') : t('rc.hold.CR_VI_TEST_LIMIT', { limit: lot.crViLimitMgKg ?? '3.000' })) : t(`rc.hold.${hold}`)))
  return t('rc.lot.quarantine', { why: why.length > 0 ? why.join('; ') : t('rc.hold.quality') })
}

function LotsTab({ receipt, model, actions }: { receipt: Receipt; model: ReceiptRecordModel; actions?: ReceiptRecordActions }) {
  const t = useT('buying')
  if (!model.lots.value) {
    return model.lots.problem ? (
      <Card padded>
        <EmptyState title={t('common.partFailed', { part: t('rc.tab.lots') })} description={t(model.lots.problem)} action={<Button size="sm" onClick={() => actions?.onRetryLots?.()}>{t('common.retry')}</Button>} />
      </Card>
    ) : (
      <Card padded aria-busy="true">
        <p className="fw-by-hint" role="status">
          <Spinner size={14} /> {t('common.partLoading', { part: t('rc.tab.lots') })}
        </p>
      </Card>
    )
  }
  if (model.lots.value.length === 0) {
    return (
      <Card padded>
        <EmptyState title={t('rc.lots.none')} description={t('rc.lots.noneBody')} />
      </Card>
    )
  }
  return (
    <div className="fw-by-stack">
      {model.lots.value.map((lot) => (
        <LotCard key={lot.id} lot={lot} receipt={receipt} model={model} actions={actions} />
      ))}
    </div>
  )
}

function LotCard({ lot, receipt, model, actions }: { lot: LotWithHides; receipt: Receipt; model: ReceiptRecordModel; actions?: ReceiptRecordActions }) {
  const t = useT('buying')
  const td = useT(DAILY)
  const locale = useLocale()
  const line = receipt.lines.find((entry) => entry.seq === lot.lineSeq) ?? null
  const unit = line ? t(`uom.${line.item.baseUom}`) : ''
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const picked = lot.hides.filter((hide) => selected.includes(hide.id))
  const columns = useMemo<ColDef<ReceiptHide>[]>(() => {
    const AreaCell = ({ data }: ICellRendererParams<ReceiptHide>) =>
      data ? (
        <span className="fw-by-cell">
          <span className="fw-by-num">
            {counted(quantity(data.area, locale), t(`uom.${data.areaUom}`))}
          </span>
          <span className="fw-by-cell-sub">{data.areaUom !== line?.item.baseUom ? `${quantity(data.baseArea, locale)} ${unit}` : ''}</span>
        </span>
      ) : null
    const StateCell = ({ data }: ICellRendererParams<ReceiptHide>) => (data ? <Tag tone={data.state === 'FULL' ? 'success' : data.state === 'CONSUMED' || data.state === 'SCRAPPED' || data.state === 'RETURNED' ? 'neutral' : 'info'}>{t(`rc.hideState.${data.state}`)}</Tag> : null)
    const OnHandCell = ({ data }: ICellRendererParams<ReceiptHide>) => (data ? <span className="fw-by-num">{`${quantity(data.onHand, locale)} ${unit}`}</span> : null)
    return [
      { colId: 'code', headerName: t('rc.hide.tag'), field: 'code', minWidth: 170, flex: 1.1, cellClass: 'fw-by-code' },
      { colId: 'tannery', headerName: t('rc.sheet.tannery'), field: 'supplierCode', minWidth: 160, flex: 0.9, valueFormatter: (params) => params.value ?? '—' },
      { colId: 'area', headerName: t('rc.sheet.area'), minWidth: 120, flex: 0.8, cellRenderer: AreaCell },
      { colId: 'grade', headerName: t('rc.sheet.grade'), field: 'grade', minWidth: 80, flex: 0.5, valueFormatter: (params) => params.value ?? '—' },
      { colId: 'thickness', headerName: t('rc.sheet.thickness'), field: 'thicknessMm', minWidth: 130, flex: 0.6, valueFormatter: (params) => (params.value ? `${params.value} mm` : '—') },
      { colId: 'shade', headerName: t('rc.sheet.shade'), field: 'shade', minWidth: 90, flex: 0.6, valueFormatter: (params) => params.value ?? '—' },
      { colId: 'defects', headerName: t('rc.sheet.defects'), field: 'defects', minWidth: 160, flex: 1.2, tooltipField: 'defects', valueFormatter: (params) => params.value ?? '—' },
      { colId: 'state', headerName: t('rc.hide.state'), minWidth: 110, flex: 0.7, cellRenderer: StateCell },
      { colId: 'onHand', headerName: t('rc.hide.onHand'), minWidth: 110, flex: 0.7, type: 'rightAligned', cellRenderer: OnHandCell },
    ]
  }, [t, locale, line, unit])

  return (
    <Card padded>
      <div className="fw-by-stack">
        <div className="fw-by-card-head">
          <h3 className="fw-by-h3">
            {/* Warehouse › Lots & traceability (SCR-201): the lot's stock, trace and moves; its release links on from there. */}
            <Link className="fw-by-link" href={`${model.prefix}/warehouse/lots/${encodeURIComponent(lot.id)}`}>
              {lot.code}
            </Link>
            <span className="fw-by-title-sub">{line ? `· ${line.item.code} ${line.item.name}${line.colour ? ` · ${line.colour.name}` : ''}` : ''}</span>
          </h3>
          <span className="fw-by-meta">
            <Pill tone={LOT_TONE[lot.qualityStatus]}>{t(`lotStatus.${lot.qualityStatus}`)}</Pill>
            {lot.requiresCrViTest && <Pill tone={CR_VI_TONE[lot.crViStatus]}>{t(`crVi.${lot.crViStatus}`)}</Pill>}
          </span>
        </div>
        <p className="fw-by-text">
          {lot.qualityStatus === 'RELEASED' ? <CheckCircle2 size={14} className="fw-by-ico is-ok" aria-hidden /> : lot.qualityStatus === 'QUARANTINE' ? <AlertTriangle size={14} className="fw-by-ico is-warning" aria-hidden /> : <XCircle size={14} className="fw-by-ico is-blocked" aria-hidden />} {lotWords(lot, t)}
        </p>
        <KeyValue
          dense
          columns={3}
          labelCase="sentence"
          items={[
            { label: t('rc.receive.supplierLot'), value: lot.supplierLotRef ?? '—' },
            { label: t('rc.receive.dyeBatch'), value: lot.dyeBatch ?? '—' },
            { label: t('rc.receive.shade'), value: lot.shade ?? '—' },
            { label: t('rc.lots.received'), value: `${quantity(lot.baseQuantity, locale)} ${unit}${lot.hideCount > 0 ? ` · ${t('rc.hides', { count: lot.hideCount })}` : ''}` },
            { label: t('rc.lots.onHand'), value: `${quantity(lot.onHand, locale)} ${unit}` },
            { label: t('rc.lots.receivedAt'), value: lot.receivedAt ? formatDateTime(lot.receivedAt, { locale, timeZone: model.timeZone }) : '—' },
          ]}
        />
        {lot.qualityStatus === 'QUARANTINE' && <p className="fw-by-hint">{t('rc.lots.releaseWhere')}</p>}
        {model.daily?.can.claimsView && (
          <span className="fw-by-actions">
            {/* B-W2a-63: the lot back to the tannery (Purchasing › Returns & claims, its Return to supplier dialog), or its claims. */}
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/purchasing/claims?return=1&lot=${encodeURIComponent(lot.id)}`}>
                <PackageX size={13} aria-hidden /> {td('lots.return')}
              </Link>
            </Button>
            <Link className="fw-by-link" href={`${model.prefix}/purchasing/claims?lot=${encodeURIComponent(lot.id)}`}>
              {td('lots.claims')}
            </Link>
          </span>
        )}
        {lot.hides.length > 0 && (
          <ListFrame<ReceiptHide>
            label={t('rc.lots.hidesLabel', { lot: lot.code })}
            rows={lot.hides}
            rowId={(hide) => hide.id}
            columns={columns}
            rowKind="text"
            count={t('rc.sheet.sumBase', { count: lot.hides.length, area: quantity(lot.baseQuantity, locale), unit })}
            selection={{
              selected,
              onChange: setSelected,
              actions: (
                <Button size="sm" aria-label={t('rc.bulk.exportHides', { count: picked.length })} onClick={() => actions?.onExportHides?.(picked.map((hide) => hide.id))}>
                  <Download size={13} aria-hidden /> <SelectionLabel>{t('rc.bulk.exportHides', { count: picked.length })}</SelectionLabel>
                </Button>
              ),
            }}
          />
        )}
      </div>
    </Card>
  )
}

function ReverseDialog({ receipt, model, actions }: { receipt: Receipt; model: ReceiptRecordModel; actions?: ReceiptRecordActions }) {
  const t = useT('buying')
  const dialog = model.dialog!
  const blockers = receipt.reversal?.blockers ?? []
  const lots = receipt.lines.flatMap((line) => line.lots.map((lot) => lot.code))
  const location = receipt.reversal?.location ?? receipt.location?.code ?? '—'
  const held = model.busy ? t('held.busy') : blockers.length > 0 ? t('rc.reverse.used') : dialog.reason.trim().length < 3 ? t('rc.reverse.reasonNeeded') : null
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('rc.reverse.title', { number: receipt.number })}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onDialog?.(null)}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" tone="danger" heldReason={held} onClick={() => actions?.onReverse?.()}>
            {model.busy && <Spinner size={12} />} {t('rc.reverse.confirm')}
          </Button>
        </>
      }
    >
      <div className="fw-by-dialog">
        {blockers.length > 0 ? (
          <>
            <Banner tone="danger" title={t('rc.reverse.usedTitle')} />
            <ul className="fw-by-checks">
              {blockers.map((blocker, index) => (
                <li key={`${blocker.code}-${index}`} className="fw-by-check">
                  <XCircle size={16} className="fw-by-ico is-blocked" aria-hidden />
                  <span className="fw-by-check-body">
                    {t(`rc.blocker.${blocker.code}`, { what: blocker.items.map((item) => `${t(`rc.blocker.kind.${item.kind}`)} ${item.code}`).join(', '), where: blocker.code === 'LEFT_STOCK' || blocker.code === 'ADDED' ? t(`rc.moveReason.${moveReasonKey(blocker.where)}`) : blocker.where === REVERSAL_OTHER_CUSTOMER ? t('rc.blocker.otherCustomer') : blocker.where === REVERSAL_OTHER_SITE ? t('rc.blocker.otherSite') : blocker.where, location, count: blocker.items.length })}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ul className="fw-by-list">
            <li>{t('rc.reverse.moves', { count: reversalMoves(receipt) })}</li>
            {lots.length > 0 && <li>{t('rc.reverse.lots', { lots: lots.join(', '), count: lots.length })}</li>}
            {receipt.purchaseOrder && <li>{t('rc.reverse.order', { number: receipt.purchaseOrder.number })}</li>}
            <li>{t('rc.reverse.kept')}</li>
          </ul>
        )}
        {blockers.length === 0 && (
          <Field label={t('rc.reverse.reason')} required hint={t('rc.reverse.reasonHint')}>
            <Textarea rows={3} maxLength={500} value={dialog.reason} onChange={(event) => actions?.onDialog?.({ kind: 'reverse', reason: event.target.value })} autoFocus />
          </Field>
        )}
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem.key, model.dialogProblem.params)} />}
      </div>
    </Modal>
  )
}

/** A stock move's reason (factory-db StockMoveReason) as one of this app's words, else "other". */
function moveReasonKey(reason: string): string {
  const known = ['SCRAP', 'ADJUSTMENT', 'COUNT', 'ISSUE', 'RETURN', 'TRANSFER', 'RECEIPT', 'OPENING']
  return known.includes(reason.toUpperCase()) ? reason.toUpperCase() : 'OTHER'
}
