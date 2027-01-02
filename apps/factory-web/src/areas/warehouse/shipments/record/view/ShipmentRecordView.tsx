'use client'

import { useEffect, type ReactElement, type ReactNode } from 'react'
import Link from 'next/link'
import { FileX, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { Shipment } from '../../api'
import { actsOnShipments, hasLeft, isFinal, isWideTab, labelsToBuy, nextStep, openChecks, placeOf, readyChecks, RECORD_TABS, STATUS_TONE, trackingChip, type RecordTab, type StepKind } from '../../model'
// F-OP-130 (order page N6, R-5): every order the shipment carries.
import { orderWords, shipmentBackOf, shipmentOrders } from '../../model'
import { useBackPlace } from '../../../../../lib/record-frame/use-back'
import { useBackWords } from '../../../../sales/orders/record/band/view/BandParts' // owr-s3-26 (R-63): the one Back words of the office's bands
import { DEPTH_NS } from '../../queue/shared/depth'
import { DOOR_NS } from '../../queue/shared/door-words' // F-OS-203
// ---- B-TH-264: the shipment on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { Place } from '../../../../../lib/stand-still/Place'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import type { ShipmentRecordActions, ShipmentRecordModel } from '../record-model'
import { undoDoorsOf } from '../doors' // owr-b-69 (BLOCKS D44, D47)
// B-W2b-410: the record's parts in depth (holds, split, cartons, how it travels, label prints, papers, delivery, notice).
import type { ShipmentDepthSlots } from '../../queue/record-depth'
import { CarrierTab } from './CarrierTab'
import { ShipmentDialogs } from './Dialogs'
import { DocumentsTab } from './DocumentsTab'
import { ExportTab } from './ExportTab'
import { InvoiceTab } from './InvoiceTab'
import { LinesTab } from './LinesTab'
import { TrackingTab } from './TrackingTab'
import { PAGE_NS } from '../../page/model'
import '../../shipments.css'

export type { ShipmentRecordActions, ShipmentRecordModel } from '../record-model'

/**
 * SCR-067 — a shipment (design warehouse.shipments "Record: Shipment"; 00 §2.2; Owner L1: the tabs always in view), on RecordFrame
 * (B-TH-264; the rule of picture 38). The band in the shell's band row: ‹ Shipments, "<number> · <customer> · <city CC>", ONE state
 * pill, the order, the customer's PO, who carries it (and the tracking once it left), the next step as the primary — Mark packed →
 * Issue DDT → Buy labels → Mark handed over, each held with its reason —, the Thread button (⌘J), ⋯ (Annul DDT…, Cancel shipment,
 * Change delivery, the driver's pack …, its Keyboard line). The thread is docked beside every tab (40 %; one third on Lines &
 * cartons under 1600 px): "Reply to <customer>" reaches this shipment's customer only, its files are this shipment's; Activity's
 * tools are in its "⋯" (R-ACT). The tabs 7 → 5: Lines & cartons (Ready to ship: every check the law and the customer need with its
 * fix; the lines from released garments only; the cartons), Documents (the DDT: the draft and its problems, issued once with its
 * number and frozen, annulled with its reason; the Declaration of Conformity and the user information; the customer's document
 * link; the files open in the File viewer), Carrier & tracking (who carries it, the labels, then the carrier's events and the proof
 * of delivery: every action of Carrier & label and Tracking & delivery), Export (the intra-EU transport evidence) and Invoice (the
 * freight charged — the one price on a shipment, drawn only with the price grain). ONE notice in the body column.
 */
// B-W2b-170: `trackingLink`, the container's tracking-page card (links.tracking) on Carrier & tracking.
// B-W2b-410: `depth`, the parts in depth (each its own container) slotted into the tabs, the band and ⋯.
// B-TH-264: `thread` the docked thread (the office's OfficeRecordThread docked, or a design case's).
// owb-ss3 step 3.3: `leg`, the container's "to our warehouse first" notice (where it is, its act, the leg's window) in the notices.
// `onePage`: the shipment on one page (../../page), in the place of the tabs; `partsOpen`: a part's own address is open, with the way back.
export function ShipmentRecordView({ model, actions, thread, trackingLink, depth, leg, onePage, partsOpen }: { model: ShipmentRecordModel; actions?: ShipmentRecordActions; thread?: ReactNode; trackingLink?: ReactNode; depth?: ShipmentDepthSlots; leg?: ReactNode; onePage?: ReactNode; partsOpen?: boolean }) {
  return (
    <WithMessages namespaces={['shipments', 'lists', 'records', PAGE_NS, /* F-OP-130 */ DEPTH_NS, DOOR_NS /* F-OS-203 */]}>
      <ShipmentRecord model={model} actions={actions} thread={thread} trackingLink={trackingLink} depth={depth} leg={leg} onePage={onePage} partsOpen={partsOpen} />
    </WithMessages>
  )
}

function ShipmentRecord({ model, actions, thread, trackingLink, depth, leg, onePage, partsOpen }: { model: ShipmentRecordModel; actions?: ShipmentRecordActions; thread?: ReactNode; trackingLink?: ReactNode; depth?: ShipmentDepthSlots; leg?: ReactNode; onePage?: ReactNode; partsOpen?: boolean }) {
  const t = useT('shipments')
  const listHref = `${model.prefix}/warehouse/shipments`
  const loaded = model.shipment
  // owr-s3-26 (look R-63; plan § 5p point 2): Back goes where the person came from and says it (shipmentBackOf); the list before the read.
  const backPlace = useBackPlace({ prefix: model.prefix, here: loaded.status === 'ready' ? `${listHref}/${encodeURIComponent(loaded.value.id)}` : listHref })
  const backWords = useBackWords()
  const back = shipmentBackOf(backPlace, listHref, loaded.status === 'ready' ? shipmentOrders(loaded.value) : [])
  const backLink = <Link href={back.href}>{back.word.kind === 'list' ? t('record.back') : back.word.kind === 'order' ? back.word.number : backWords(back.word.place, t('record.back'))}</Link>

  if (loaded.status !== 'ready') {
    return (
      <RecordFrame
        recordType="Shipment"
        personId={model.personId ?? null}
        // owr-b-6a (D12): the states before the read draw the same design band (no jump once the shipment is read).
        band={{ back: backLink, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('record.title'), moreLabel: t('record.more'), design: true }}
        thread={null}
        threadLabel={t('record.dockLabel')}
      >
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-sh-hint" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-sh-stack">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} height={22} />
              ))}
            </div>
          </Card>
        ) : (
          <Card padded>
            <EmptyState
              icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
              title={t(`record.state.${loaded.status}.title`)}
              description={loaded.status === 'error' ? t(loaded.problem) : t(`record.state.${loaded.status}.body`)}
              action={
                loaded.status === 'error' ? (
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
          </Card>
        )}
      </RecordFrame>
    )
  }
  return <ReadyRecord shipment={loaded.value} model={model} actions={actions} thread={thread} trackingLink={trackingLink} depth={depth} leg={leg} onePage={onePage} partsOpen={partsOpen} backLink={backLink} />
}

const STEP_DIALOG: Record<Exclude<StepKind, 'pack'>, 'issueDdt' | 'handOver'> = { issueDdt: 'issueDdt', handOver: 'handOver' }

function ReadyRecord({ shipment, model, actions, thread, trackingLink, depth, leg, onePage, partsOpen, backLink }: { shipment: Shipment; model: ShipmentRecordModel; actions?: ShipmentRecordActions; thread?: ReactNode; trackingLink?: ReactNode; depth?: ShipmentDepthSlots; leg?: ReactNode; onePage?: ReactNode; partsOpen?: boolean; backLink: ReactElement }) {
  const t = useT('shipments')
  const d = useT(DEPTH_NS) // F-OP-130
  const p = useT(PAGE_NS)
  const locale = useLocale()
  // F-OP-130 (order page N6, R-5): the orders it carries (its lines' orders), the first first; one while N6 is held off.
  const orders = shipmentOrders(shipment)
  const orderHref = (orderId: string) => `${model.prefix}/sales/orders/${orderId}?tab=shipments`
  const recordHref = `${model.prefix}/warehouse/shipments/${shipment.id}`
  const liveDdt = model.ddts.value?.find((row) => row.status === 'LIVE') ?? null
  const facts = { shipment, ddt: liveDdt, labels: model.labels?.value ?? null, documents: model.documents.value }
  // The courier's label is bought behind the dots or on its tab; a carrier booked by hand has none to buy.
  const step = nextStep(facts, model.can)
  const toBuy = depth?.noLabels || !model.can.buyLabels ? 0 : labelsToBuy(facts)
  // B-W2b-410: a hold in force stops packing, labels and the hand-over (the DB refuses them): the primary says why.
  const holdHeld = depth?.stepHeld && step.kind && step.kind !== 'issueDdt' ? depth.stepHeld : null
  // Held for the credit limit alone, packed goods answer the press: the yes is asked, or somebody said no.
  const leaveHeld = step.kind === 'handOver' && depth?.waitsForCredit ? null : holdHeld
  // Who packs has ONE window from here to the paper and the label; the goods leave with one press (another time: in ⋯).
  const byWindow = model.packs === true && (step.kind === 'pack' || (step.kind === 'issueDdt' && !step.held))
  const leavesNow = step.kind === 'handOver' && !step.held && actions?.onLeft !== undefined
  const stepHeld = byWindow ? (step.kind === 'pack' ? (holdHeld ?? null) : null) ?? (model.busy ? t('held.busy') : null) : step.held ? t(step.held.key, step.held.params) : (leaveHeld ?? (model.busy ? t('held.busy') : null))
  const checks = readyChecks(facts)
  const runStep = () => {
    if (!step.kind || stepHeld) return
    if (byWindow) actions?.onPackWindow?.()
    else if (leavesNow) actions?.onLeft?.()
    else if (step.kind === 'pack') actions?.onPack?.()
    else actions?.onDialog?.({ kind: STEP_DIALOG[step.kind] })
  }

  // Keys: ⌘↵ the next step; d issue DDT, l buy labels (each opens its confirm; never while typing or in a dialog). ⌘J is the
  // frame's (the thread).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      if (target?.closest('[role="dialog"]') || model.dialog || typing) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        runStep()
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'd' && step.kind === 'issueDdt' && !stepHeld) {
        event.preventDefault()
        if (byWindow) actions?.onPackWindow?.()
        else actions?.onDialog?.({ kind: 'issueDdt' })
      } else if (event.key === 'l' && toBuy > 0 && !holdHeld) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'buyLabels' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const open = openChecks(checks)
  const tabCount = (tab: RecordTab): number | null => {
    if (tab === 'lines') return shipment.lines.length
    if (tab === 'documents') return model.documents.value ? model.documents.value.documents.filter((entry) => entry.byLink).length : null
    // B-TH-264: Carrier & tracking counts the parcels a carrier takes (the tracking events are read inside it).
    if (tab === 'carrier') return shipment.transportBy === 'CARRIER' ? shipment.parcels.length : null
    return null
  }
  const problemTabs = new Set<RecordTab>(checks.filter((check) => check.state === 'open').map((check) => check.tab))
  // The evidence is chased after the goods left: its dot shows while it is awaited or partial.
  const evidenceOpen = shipment.transportEvidence.status === 'AWAITED' || shipment.transportEvidence.status === 'PARTIAL'
  const parts: TabItem[] = RECORD_TABS.map((tab) => ({
    id: tab,
    href: `${recordHref}?tab=${tab}`,
    label:
      (problemTabs.has(tab) && !isFinal(shipment.status) && !hasLeft(shipment.status)) || (tab === 'export' && evidenceOpen) ? (
        <span className="fw-sh-tablabel">
          {t(`tab.${tab}`)}
          <span className="fw-sh-dot" aria-label={t('tab.problem')} role="img" />
        </span>
      ) : (
        t(`tab.${tab}`)
      ),
    count: tabCount(tab),
  }))
  const tabs: TabItem[] = partsOpen ? [{ id: 'page', href: recordHref, label: p('parts.back') }, ...parts] : parts

  const primary = step.kind ? (
    <Button size="sm" variant="primary" heldReason={stepHeld} onClick={runStep} aria-keyshortcuts={step.kind === 'issueDdt' ? 'd Meta+Enter' : 'Meta+Enter Control+Enter'}>
      {t(byWindow ? (step.kind === 'pack' ? 'step.packWindow' : 'step.paper') : step.kind === 'handOver' ? 'step.left' : `step.${step.kind}`, { number: model.preview?.value?.expectedNumber ?? '' })}
    </Button>
  ) : model.arrives ? (
    <Button size="sm" variant="primary" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions?.onDelivered?.()}>
      {t('step.delivered')}
    </Button>
  ) : model.mayArrive ? (
    // The head would take a second line for it, over the page that stands already.
    <Place>
      <Button size="sm" variant="primary" tabIndex={-1}>
        {t('step.delivered')}
      </Button>
    </Place>
  ) : null

  const annulHeld = !model.can.annulDdt ? t('held.noAnnul') : shipment.status === 'DELIVERED' || shipment.status === 'RETURNED' ? t('held.annulDelivered') : null
  const cancelHeld = !model.can.manage ? t('held.noManage') : shipment.parcels.some((parcel) => parcel.trackingNumber) ? t('held.cancelLabels') : liveDdt ? t('held.cancelDdt') : null
  const deliveryHeld = !model.can.manage ? t('held.noManage') : liveDdt ? t('held.deliveryDdt') : null
  const more: MenuItemDef[] = [
    ...(onePage ? RECORD_TABS.map((tab) => ({ id: `part-${tab}`, label: p(`parts.${tab}`), href: `${recordHref}?tab=${tab}` })) : []),
    ...(shipment.status === 'DRAFT' || shipment.status === 'PACKED' ? [{ id: 'delivery', label: t('action.delivery'), disabled: !!deliveryHeld, description: deliveryHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'delivery' }) }] : []),
    ...(liveDdt ? [{ id: 'annul', label: t('action.annul', { number: liveDdt.number }), disabled: !!annulHeld, description: annulHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'annulDdt', ddtId: liveDdt.id }) }] : []),
    ...(toBuy > 0 ? [{ id: 'buyLabels', label: t(model.labels?.value?.testMode === true ? 'step.buyLabelsTest' : 'step.buyLabels', { count: toBuy }), disabled: !!holdHeld, description: holdHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'buyLabels' as const }) }] : []),
    ...(leavesNow ? [{ id: 'leftAt', label: t('action.leftAt'), disabled: !!stepHeld, description: stepHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'handOver' as const }) }] : []),
    ...(shipment.status === 'PACKED' && model.packs === true && (liveDdt || shipment.parcels.some((parcel) => parcel.trackingNumber)) ? [{ id: 'takeBack', label: t('action.takeBackPack'), disabled: model.busy === true, onSelect: () => actions?.onTakeBackPack?.() }] : shipment.status === 'PACKED' && model.can.pack ? [{ id: 'unpack', label: t('action.unpack'), disabled: !!liveDdt || shipment.parcels.some((parcel) => parcel.trackingNumber), description: liveDdt ? t('held.unpackDdt') : shipment.parcels.some((parcel) => parcel.trackingNumber) ? t('held.unpackLabels') : undefined, onSelect: () => actions?.onDialog?.({ kind: 'unpack' }) }] : []),
    ...(shipment.status === 'DRAFT' || shipment.status === 'PACKED' ? [{ id: 'cancel', label: t('action.cancel'), disabled: !!cancelHeld, description: cancelHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'cancel' }) }] : []),
    // owr-b-69 (BLOCKS D44, D47): Undo shipped… / Undo delivered… / Undo returned… — only when offered; held with the API's own first stop.
    ...undoDoorsOf(shipment.status, model.undo).map((door) => ({ id: door.kind === 'shipped' ? 'undoShipped' : 'undoDelivered', label: t(door.label), disabled: !!door.held, description: door.held ?? undefined, onSelect: () => actions?.onUndo?.(door.kind) })),
    // B-W2a-71: the driver's pack (design tab:sh-tab-pack "All documents"), in a new tab.
    ...(shipment.status !== 'CANCELLED' ? [{ id: 'pack', label: t('action.pack'), href: `${recordHref}/pack`, target: '_blank' as const }] : []),
    // F-OP-130 (N6): Open order … for every order it carries.
    ...(model.can.viewOrders ? orders.map((order, index) => ({ id: index === 0 ? 'order' : `order-${order.id}`, label: t('action.openOrder', { number: order.number }), href: orderHref(order.id) })) : []),
    {
      id: 'copy',
      label: t('action.copyNumber'),
      onSelect: () => {
        void navigator.clipboard?.writeText(shipment.number).catch(() => undefined)
      },
    },
    // B-W2b-410: Place a hold…, Split…
    ...(depth?.more ?? []),
  ]

  const place = placeOf(shipment.shipTo)
  const trackingProblem = model.tracking?.value?.problem
  const chip = trackingChip(shipment.status, model.tracking?.value ?? null)

  return (
    <>
      <RecordFrame
        recordType="Shipment"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        defaultWidth={!onePage && isWideTab(model.tab) ? 'grid' : undefined /* F-SA-263 */}
        record={thread ? { type: 'Shipment', id: shipment.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: backLink,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Shipments · the number · the plain words · ONE pill · the chips
          // (outlined in their own tone) · ONE main (the next step) · ⋯ (today's lines, the shell's Print INSIDE it, the Keyboard line). No
          // Chat, no picture (the design draws them for no shipment), no Live word.
          // owr-b-22b (B2/B3/B4; the work order's band, owr-b-14 14.1): `ref` = who · code · place — the customer, the order(s) it carries
          // with their PO (a link with the right, as before) and the city; the chips = ONE status + its state flag only: the carrier's
          // tracking once it left, the open checks before. Left the band: the "made elsewhere" tag (the body's notice says it, the
          // ELSEWHERE banner below, and the Documents tab's tag) and the carrier · service (Carrier & tracking: CarrierTab's facts).
          // owr-b-28 (28.7; look B-16 (1); the lead's yes as S3's owner, 2026-11-30): ONE order → as before (the order with its PO, a link
          // with the right); TWO or more → "customer · N orders · city", the count in words, no links and no POs in the band (the Lines
          // groups show each order with its PO): ONE row at PC.
          title: <span className="fw-sh-title">{shipment.number}</span>,
          ref: (
            <span>
              {shipment.party.legalName}
              {orders.length > 1 ? ` · ${t('record.orders', { count: orders.length })}` : null}
              {orders.length === 1 ? (
                <>
                  {' · '}
                  <span role="list" aria-label={d('shipOrders.of')}>
                    {orders.map((order, index) => (
                      <span key={order.id} role="listitem">
                        {index > 0 ? ', ' : null}
                        {model.can.viewOrders ? (
                          <Link className="fw-sh-link" href={orderHref(order.id)}>
                            {t('record.order', { number: orderWords(order, (ref) => t('record.customerRef', { ref })) })}
                          </Link>
                        ) : (
                          t('record.order', { number: orderWords(order, (ref) => t('record.customerRef', { ref })) })
                        )}
                      </span>
                    ))}
                  </span>
                </>
              ) : null}
              {place ? ` · ${place}` : null}
            </span>
          ),
          status: <Pill tone={STATUS_TONE[shipment.status]} className={chipClassOf(STATUS_TONE[shipment.status])}>{t(`status.${shipment.status}`)}</Pill>,
          meta: (
            <>
              {/* owr-b-22b (B6): the tracking only while it says more than the status — a delivered shipment says "Delivered" once. */}
              {chip && <Tag tone={chip.tone} className={chipClassOf(chip.tone)}>{t(chip.words.key, chip.words.params)}</Tag>}
              {!isFinal(shipment.status) && !hasLeft(shipment.status) && open > 0 && <Tag tone="warning" className={chipClassOf('warning')}>{t('record.checksOpen', { count: open })}</Tag>}
            </>
          ),
          primary,
          more,
          moreLabel: t('record.more'),
          design: true, // owr-b-6a
        }}
      >
        <div className="fw-sh">
          {onePage ? null : <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />}

          {/* B-TH-264: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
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
              >
                {model.notice.detail}
              </Banner>
            )}
            {shipment.status === 'CANCELLED' && <Banner tone="danger" title={t('record.cancelled', { reason: shipment.cancelReason ?? '—' })} />}
            {/* F-OP-123 (N5): a shipment made elsewhere left with its paper DDT: never "issue the replacement DDT". */}
            {shipment.origin === 'ELSEWHERE' ? (
              <Banner tone="info" title={shipment.externalDdt ? d('elsewhere.noNexusDdt', { ddt: shipment.externalDdt.number, date: formatDate(`${shipment.externalDdt.date}T12:00:00Z`, { locale }) }) : d('elsewhere.noNexusDdtInvoice')} />
            ) : (
              shipment.status === 'SHIPPED' && shipment.ddtRequired && !liveDdt && model.ddts.value && <Banner tone="danger" title={t('record.needsDdt')} />
            )}
            {depth?.banner}
            {leg /* owb-ss3 */}
            {trackingProblem && <Banner tone="warning" title={t('record.trackingProblem')}>{trackingProblem}</Banner>}
            {model.changed && (
              <Banner
                tone="info"
                title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
                action={
                  <Button size="sm" onClick={() => actions?.onReload?.()}>
                    {t('record.reload')}
                  </Button>
                }
              />
            )}
            {hasLeft(shipment.status) && shipment.shippedAt && <Banner tone="info" title={t('record.shipped', { when: formatDateTime(shipment.shippedAt, { locale }) })} />}
            {!actsOnShipments(model.can) && !isFinal(shipment.status) && <Banner tone="info" title={t('record.readOnly')} />}
          </RecordNotices>

          {onePage}
          {onePage ? null : (
          <div className="fw-sh-main">
            {model.tab === 'lines' && <LinesTab shipment={shipment} checks={checks} model={model} actions={actions} depth={depth ? { cartons: depth.cartons, holds: depth.holds, held: depth.held } : undefined} />}
            {model.tab === 'documents' && <DocumentsTab shipment={shipment} model={model} actions={actions} papers={depth?.papers} />}
            {/* B-TH-264: Carrier & tracking — who carries it and the labels, then the carrier's events and the delivery (both bodies as they are). */}
            {model.tab === 'carrier' && (
              <div className="fw-sh-stack">
                <CarrierTab shipment={shipment} model={model} actions={actions} depth={depth ? { booking: depth.booking, labels: depth.labels, noLabels: depth.noLabels } : undefined} />
                <TrackingTab shipment={shipment} model={model} actions={actions} trackingLink={trackingLink} depth={depth ? { delivery: depth.delivery, notice: depth.notice } : undefined} />
              </div>
            )}
            {/* B-W2b-412: the export papers in place of W2a's destination card. */}
            {model.tab === 'export' && <ExportTab shipment={shipment} model={model} actions={actions} papers={depth?.exportPapers} />}
            {model.tab === 'invoice' && <InvoiceTab shipment={shipment} model={model} actions={actions} />}
          </div>
          )}
        </div>
      </RecordFrame>

      <ShipmentDialogs shipment={shipment} model={model} actions={actions} />
      {depth?.dialogs}
    </>
  )
}

/** A tab's part while it loads, or when its read failed (never drawn as empty): with Try again. */
export function PartState({ problem, onRetry, label }: { problem: string | null; onRetry?: () => void; label: string }) {
  const t = useT('shipments')
  if (problem) {
    return (
      <Card padded>
        <EmptyState
          title={t('part.failed', { part: label })}
          description={t(problem)}
          action={
            onRetry ? (
              <Button size="sm" onClick={onRetry}>
                {t('common.retry')}
              </Button>
            ) : undefined
          }
        />
      </Card>
    )
  }
  return (
    <Card padded aria-busy="true">
      <p className="fw-sh-hint" role="status">
        <Spinner size={14} /> {t('part.loading', { part: label })}
      </p>
    </Card>
  )
}
