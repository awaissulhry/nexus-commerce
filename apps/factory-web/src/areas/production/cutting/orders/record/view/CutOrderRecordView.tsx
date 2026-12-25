'use client'

import Link from 'next/link'
import { CheckCheck, FileText, FileX, Send, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Part, Phrase } from '../../../model'
import type { CutOrderRecord, Printer, PrintAnswer, Reconciliation, RollCandidates } from '../../api'
import { backHeld, cancelHeld, liveLays, newLeatherTicketHeld, ORDER_TABS, ORDER_TONE, ORDERS_NAMESPACE, orderMaterial, planPhrase, releaseHeld, sheetHref, type OrderTab, type OrdersCan, type ReconcileDraft } from '../../model'
import { OrdersMessages, useSay } from '../../view/parts'
import { CancelLayDialog, PrintDialog, ReasonDialog, ReconcileDialog, RollsDialog, VoidDialog } from './dialogs'
import { LaysTab, PiecesTab, TicketsTab, YieldTab } from './tabs'
import '../../../cutting.css'
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../../../../lib/i18n/rights'
// F-PR-02: its customers (owr-b-22b: in the Lay tab's facts, no longer on the band).
import { customersText } from '../../../../_shared/customer/model'
// ---- owr-b-6c (plan § 3 D12, pattern M): the cut order on the shared record frame (the design band in the shell's band row) ----
import { RecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../../_shared/record-frame/band-chip'
import { PliesDialog } from './PliesDialog' // owr-s5-gh-plies (S5-05)

export type OrderDialog =
  | { readonly kind: 'rolls'; readonly layId: string }
  /** owr-s5-gh-plies (glitch hunt S5-05): "Change plies…" of one lay. */
  | { readonly kind: 'plies'; readonly layId: string }
  | { readonly kind: 'reconcile' }
  | { readonly kind: 'print'; readonly ticketIds: readonly string[] }
  | { readonly kind: 'void'; readonly ticketId: string }
  | { readonly kind: 'back' }
  | { readonly kind: 'cancel' }
  /** owr-s5-gh-lay (glitch hunt S5-04): one lay that will not be cut. */
  | { readonly kind: 'cancelLay'; readonly layId: string }

export interface CutOrderRecordModel {
  readonly prefix: string
  readonly can: OrdersCan
  readonly tab: OrderTab
  readonly timeZone: string
  readonly record: { readonly status: 'loading' | 'ready' | 'forbidden' | 'missing' | 'error'; readonly value: CutOrderRecord | null; readonly problem: string | null }
  /** Ordered, cut and recut per line and size, the fabric per lay (Pieces, Yield, Reconcile cut). */
  readonly recon: Part<Reconciliation>
  readonly dialog: OrderDialog | null
  /** Allocate rolls: the rolls of the fabric (read when the dialog opens). */
  readonly candidates: Part<RollCandidates>
  /** Print: the site's label printers (read when the dialog opens). */
  readonly printers: Part<readonly Printer[]>
  readonly reconcile: ReconcileDraft
  /** The label of a ticket shown, not printed (`printerId: null`). */
  readonly shown: PrintAnswer | null
  readonly busy: boolean
  readonly problem: Phrase | null
  readonly notice: { readonly tone: 'success' | 'danger' | 'info' | 'warning'; readonly words: Phrase } | null
  /** F-PR-02: the band names its customers (with parties.view) rather than their codes. */
  readonly customerNames?: boolean
  /** Design cases: the rolls ticked in Allocate rolls, the tickets selected. */
  readonly rollsPicked?: readonly string[]
  readonly ticketsSelected?: readonly string[]
}

export interface CutOrderRecordActions {
  onRetry?: () => void
  onRetryPart?: (part: 'recon' | 'candidates' | 'printers') => void
  onDialog?: (dialog: OrderDialog | null) => void
  onRelease?: () => void
  /** owr-s5-gh-plies (S5-05): the plies one lay plans, with the reason. */
  onChangePlies?: (layId: string, plies: number, reason: string) => void
  onBack?: (reason: string) => void
  onCancel?: (reason: string) => void
  /** owr-s5-gh-lay (glitch hunt S5-04): a lay that will not be cut (with the reason); a new ticket for a lay, or (none) a leather cut order. */
  onCancelLay?: (layId: string, reason: string) => void
  onNewTicket?: (layId: string | null) => void
  onAllocate?: (layId: string, rolls: { rollId: string; plies: number }[]) => void
  onRemoveRoll?: (layId: string, layRollId: string) => void
  onPrint?: (ticketIds: readonly string[], printerId: string | null | undefined, language: 'it' | 'en') => void
  onVoid?: (ticketId: string, reason: string, replace: boolean) => void
  onReconcileDraft?: (draft: ReconcileDraft) => void
  onReconcile?: () => void
  onDismissNotice?: () => void
  onDismissShown?: () => void
}

/**
 * SCR-238-order — a cut order (design production.cutting "Record: Cut", opens as a record page, W2b: a cut order of several work
 * orders, MES-034): the band (‹ Cutting, "Cut order · CO-…", its status — owr-b-22b: kind, material and colour, the plan in words,
 * due, the work orders and the customers are the Lay tab's first card —; Release while planned, Reconcile cut once cut — the record's primary —, the lay sheet / cut ticket PDF in a new tab,
 * ⋯ Back to planning and Cancel with a reason), the tabs Lay or hides (the marker; the Lays grid: lay · marker · sizes in the
 * marker · plies · length · rolls, Allocate rolls where mixing shade or shrinkage groups in one lay is refused with the reason;
 * leather: the work orders' hides), Pieces (ordered, cut and recut per line and size), Yield (fabric issued vs used vs returned,
 * per lay and summed) and Tickets (each lay's cut ticket: print, show the label, void with a reason). Never who cut, spread or
 * counted. No money.
 */
export function CutOrderRecordView({ model, actions }: { model: CutOrderRecordModel; actions?: CutOrderRecordActions }) {
  return (
    <OrdersMessages>
      <Record model={model} actions={actions} />
    </OrdersMessages>
  )
}

function Record({ model, actions }: { model: CutOrderRecordModel; actions?: CutOrderRecordActions }) {
  const t = useT(ORDERS_NAMESPACE)
  const listHref = `${model.prefix}/production/cutting`
  const loaded = model.record
  const missing = !model.can.view ? 'production.cutting.view' : null
  if (missing || loaded.status !== 'ready' || !loaded.value) {
    const busy = loaded.status === 'loading' && !missing
    // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 39): before the cut order is read (no right, reading, not found, a failed
    // read) the page draws the same design band as once it is read (‹ Cutting and its word, a Skeleton while it reads) with today's card.
    return (
      <RecordFrame recordType="CutOrder" personId={null} thread={null} threadLabel={t('record.title')} band={{ back: <Link href={listHref}>{t('record.back')}</Link>, title: busy ? <Skeleton width={240} height={22} /> : t('record.title'), moreLabel: t('record.more'), design: true }}>
        <div className="fw-cutting">
          <Card padded aria-busy={busy}>
            {busy ? (
              <div className="fw-cutting-body">
                <p className="fw-cutting-hint" role="status">
                  <Spinner size={14} /> {t('record.loading')}
                </p>
                {Array.from({ length: 5 }, (_, index) => (
                  <Skeleton key={index} height={22} />
                ))}
              </div>
            ) : (
              <EmptyState
                icon={missing || loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
                title={missing ? t('record.state.forbidden.title') : t(`record.state.${loaded.status === 'ready' ? 'missing' : loaded.status}.title`)}
                description={missing ? t('noAccess.body', { right: rightRef(missing) }) : loaded.status === 'error' ? t(loaded.problem ?? 'problem.read') : t(`record.state.${loaded.status === 'ready' ? 'missing' : loaded.status}.body`)}
                action={
                  loaded.status === 'error' && !missing ? (
                    <Button size="sm" onClick={() => actions?.onRetry?.()}>
                      {t('common.retry')}
                    </Button>
                  ) : (
                    <Button size="sm" asChild>
                      <Link href={listHref}>{t('record.backToList')}</Link>
                    </Button>
                  )
                }
              />
            )}
          </Card>
        </div>
      </RecordFrame>
    )
  }
  return <Ready record={loaded.value} model={model} actions={actions} />
}

function Ready({ record, model, actions }: { record: CutOrderRecord; model: CutOrderRecordModel; actions?: CutOrderRecordActions }) {
  const t = useT(ORDERS_NAMESPACE)
  const say = useSay()
  const order = record.cutOrder
  const recordHref = `${model.prefix}/production/cutting/orders/${order.id}`
  const lays = liveLays(record)
  const count = (tab: OrderTab): number | null => {
    if (tab === 'lay') return order.kind === 'FABRIC' ? lays.length : null
    if (tab === 'tickets') return record.tickets.filter((ticket) => ticket.status === 'OPEN' || ticket.status === 'STARTED').length || null
    return null
  }
  const tabs: TabItem[] = ORDER_TABS.map((tab) => ({ id: tab, href: tab === 'lay' ? recordHref : `${recordHref}?tab=${tab}`, label: t(`tab.${tab}`), count: count(tab) }))
  const releaseWhy = say(releaseHeld(record, model.can, model.busy))
  const reconcileWhy = !model.can.manage ? t('held.permission', { right: rightRef('production.cutorders.manage') }) : order.status === 'RECONCILED' ? t('held.reconcile.done') : order.status !== 'CUT' ? t('held.reconcile.notCut') : null
  const backWhy = say(backHeld(record, model.can, model.busy))
  const cancelWhy = say(cancelHeld(record, model.can, model.busy))
  const leatherTicketWhy = say(newLeatherTicketHeld(record, model.can, model.busy))
  const held = record.lines.filter((line) => line.workOrder.status === 'ON_HOLD')
  // ONE main: Release (a planned cut order) │ Reconcile cut (else; the primary once cut) — today's. The lay sheet / cut ticket PDF (a paper,
  // today the button beside it) is the ⋯'s TOP line, a link that opens it in a new tab; then today's lines: Back to planning, Cancel,
  // Copy the number.
  const more: MenuItemDef[] = [
    { id: 'sheet', label: t('record.sheet'), icon: <FileText size={14} aria-hidden />, href: sheetHref(model.prefix, order.id), target: '_blank' as const },
    { id: 'back', label: t('record.toPlanning'), disabled: !!backWhy, description: backWhy ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'back' }) },
    { id: 'cancel', label: t('record.cancelAction'), tone: 'danger' as const, disabled: !!cancelWhy, description: cancelWhy ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'cancel' }) },
    // owr-s5-gh-lay (glitch hunt S5-04): a leather cut order whose only ticket was voided takes a new one (a fabric lay: its row's ⋯).
    ...(order.kind === 'LEATHER'
      ? [{ id: 'newTicket', label: t('lays.newTicket'), disabled: !!leatherTicketWhy, description: leatherTicketWhy ?? undefined, onSelect: () => actions?.onNewTicket?.(null) }]
      : []),
    {
      id: 'copy',
      label: t('record.copyNumber'),
      onSelect: () => {
        void navigator.clipboard?.writeText(order.number).catch(() => undefined)
      },
    },
  ]
  const customers = customersText(order.customers, model.customerNames ?? false)
  return (
    <RecordFrame
      recordType="CutOrder"
      personId={null}
      thread={null /* a cut order has no conversation of its own */}
      threadLabel={t('record.titleOf', { number: order.number })}
      band={{
        back: <Link href={`${model.prefix}/production/cutting`}>{t('record.back')}</Link>,
        // owr-b-6c (plan § 3 D12, pattern M): ‹ Cutting · "Cut order · CO-…" (the noun stays, as today) · ONE pill (its status, today in
        // the meta) · Release │ Reconcile cut · ⋯ (the lay sheet first, the shell's Print INSIDE it, the Keyboard line). No Live word (W12).
        // owr-b-22b (B2/B3): no flag — none of its six chips was a state (kind · material · the plan · due · work orders and styles ·
        // customers): they left the band for the Lay tab's facts (CutOrderFacts, the first card of the first tab).
        title: t('record.titleOf', { number: order.number }),
        status: (
          <Pill tone={ORDER_TONE[order.status]} className={chipClassOf(ORDER_TONE[order.status])}>
            {t(`status.${order.status}`)}
          </Pill>
        ),
        primary:
          order.status === 'PLANNED' ? (
            <Button size="sm" variant="primary" heldReason={releaseWhy} onClick={() => actions?.onRelease?.()}>
              {model.busy ? <Spinner size={12} /> : <Send size={14} aria-hidden />} {t('record.release')}
            </Button>
          ) : (
            // owr-b-28 (28.1; look B-24 (3); prototype v2.css:97 `.band .acts .btn.primary`): the ONE main is the primary in every
            // state (was: primary only once CUT, a plain button while cutting, held).
            <Button size="sm" variant="primary" heldReason={reconcileWhy} onClick={() => actions?.onDialog?.({ kind: 'reconcile' })}>
              <CheckCheck size={14} aria-hidden /> {t('record.reconcile')}
            </Button>
          ),
        more,
        moreLabel: t('record.more'),
        design: true,
      }}
    >
    <div className="fw-cutting">
      <Tabs ariaLabel={t('record.tabs')} tabs={tabs} active={model.tab} size="sm" />

      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={say(model.notice.words)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {t('common.dismiss')}
            </Button>
          }
        />
      )}
      {order.status === 'CANCELLED' && <Banner tone="neutral" title={t('record.cancelled.title')}>{t('record.cancelled.body', { reason: order.cancelReason ?? t('common.noReason') })}</Banner>}
      {held.length > 0 && <Banner tone="warning" title={t('record.held.title', { count: held.length })}>{held.map((line) => t('record.held.line', { number: line.workOrder.number, reason: line.workOrder.holdReason ?? t('common.noReason') })).join(' · ')}</Banner>}
      {record.warnings.map((warning) => (
        <Banner key={warning.code} tone="warning" title={t(`warning.${warning.code}`)} />
      ))}

      <div className="fw-cutting-body">
        {model.tab === 'lay' && (
          <>
            <CutOrderFacts record={record} model={model} customers={customers} />
            <LaysTab record={record} model={model} actions={actions} />
          </>
        )}
        {model.tab === 'pieces' && <PiecesTab record={record} model={model} actions={actions} />}
        {model.tab === 'yield' && <YieldTab record={record} model={model} actions={actions} />}
        {model.tab === 'tickets' && <TicketsTab record={record} model={model} actions={actions} />}
      </div>

      {model.dialog?.kind === 'rolls' && <RollsDialog record={record} model={model} layId={model.dialog.layId} actions={actions} />}
      {model.dialog?.kind === 'plies' && <PliesDialog record={record} model={model} layId={model.dialog.layId} actions={actions} />}
      {model.dialog?.kind === 'reconcile' && <ReconcileDialog record={record} model={model} actions={actions} />}
      {model.dialog?.kind === 'print' && <PrintDialog record={record} model={model} ticketIds={model.dialog.ticketIds} actions={actions} />}
      {model.dialog?.kind === 'void' && <VoidDialog record={record} model={model} ticketId={model.dialog.ticketId} actions={actions} />}
      {(model.dialog?.kind === 'back' || model.dialog?.kind === 'cancel') && <ReasonDialog record={record} model={model} kind={model.dialog.kind} actions={actions} />}
      {model.dialog?.kind === 'cancelLay' && <CancelLayDialog record={record} model={model} layId={model.dialog.layId} actions={actions} />}
    </div>
    </RecordFrame>
  )
}

/**
 * owr-b-22b (B3; brief owr-b-22): the cut order's facts — once six chips in its band (kind · material and colour · the plan · due · its
 * work orders and styles · its customers, names only to readers who may see them, else their codes; F-PR-02) — as the first card of the
 * Lay tab, in the same words.
 */
function CutOrderFacts({ record, model, customers }: { record: CutOrderRecord; model: CutOrderRecordModel; customers: string | null }) {
  const t = useT(ORDERS_NAMESPACE)
  const locale = useLocale()
  const order = record.cutOrder
  const plan = planPhrase(order)
  return (
    <Card padded className="fw-cutting-card">
      <KeyValue
        columns={3}
        items={[
          // The labels of its own export and new-order window (csv.*, newOrder.due); the plan and the customers have their own.
          { label: t('csv.kind'), value: t(`kind.${order.kind}`) },
          { label: t('csv.material'), value: orderMaterial(order) },
          { label: t('record.facts.plan'), value: t(plan.key, plan.params) },
          { label: t('newOrder.due'), value: order.dueDate ? formatDate(`${order.dueDate}T12:00:00Z`, { locale, timeZone: model.timeZone }) : '—' },
          { label: t('csv.workOrders'), value: order.workOrders.map((workOrder) => workOrder.number).join(', ') || '—' },
          { label: t('csv.style'), value: order.styles.map((style) => style.code).join(', ') || '—' },
          ...(customers ? [{ label: t('record.facts.customers'), value: customers }] : []),
        ]}
      />
    </Card>
  )
}
