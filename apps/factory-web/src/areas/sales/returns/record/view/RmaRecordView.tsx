'use client'

import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, PackageCheck, Wrench } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, Menu, SummaryTable, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { actionsColumn, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Select, Spinner } from '@nexus/ui/primitives'
import { noFaultOpens } from '@nexus/factory-domain/sales/returns/rules'
import { returnReasonIn } from '@nexus/factory-domain/sales/returns/said'
import { CellSaveMark } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { Section } from '../../../../quality/_shared/parts'
// ---- B-TH-259: the return on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import type { ReturnLine } from '../../api'
import {
  askedForByCustomer, // owr-buildc-ns8
  creditsBlind, // F-CP-160
  decisionDraftProblems,
  effectOf,
  garmentOf,
  minorText,
  nextReturnAct,
  RETURN_STEP_TAB,
  outcomeHeldKey,
  outcomeOf,
  outcomesFor,
  ownerName,
  pickableFor,
  previewProblemsOf,
  receiptDraftOf,
  repairHref,
  requestedStep, // owr-buildc-ns8
  returnHref,
  returnStep,
  rmaCounts,
  trackingWords,
  type Words,
} from '../../model'
import { gradeDraftOf, type RmaActions, type RmaModel, type RmaTab } from '../../view-model'
import { CloseReturnModal } from '../../view/CloseReturnModal'
import { NewRepairModal } from '../../view/NewRepairModal'
import { InstantText, isPageKey, MilestoneTracker, Money, RepairStagePill, ReturnsMessages, ReturnStatusPill, say, useDayWords, useWords } from '../../view/parts'
import { EMPTY_DEPTH } from '../../depth/view-model'
import { DepthDialogs } from '../../depth/view/DepthDialogs'
import { policyHeld, printHeld } from '../../depth/model'
import { CreditWithoutReturnSection, DepthNotices, depthFacts, FeeSection, LineDepth } from '../../depth/view/DepthParts'
import { AddLinesModal } from './AddLinesModal'
import { askedByCustomer, CustomerSaid, NoteAndWish } from './CustomerSaid'
// F-CP-160: the money wall's words (a credit-only line is a price holder's decision).
import { BLIND_PRICE_KEY } from '../../../_shared/blind-price'
import { GoodsPlace } from './GoodsPlace'
import { RmaDialogs } from './RmaDialogs'
import { RestockWhy, WhichGarment, WhichGarments } from './WhichGarment'
import { sized } from '../../../../../lib/size'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'
import { STAYS } from '../../stays'

/**
 * A return's record (SCR-112, design sales.returns › Return (RMA), `?tab=lines|inspection|credit|shipments`; B-TH-259: on RecordFrame,
 * the band in the shell's row with ONE pill, the return's thread docked beside every tab — its customer's only —, Activity's tools
 * in its "⋯" (R-ACT), ONE notice; an old `?tab=activity` opens the thread): the
 * band (‹ Returns & repairs, the RMA number, the customer and order, the status; Receive goods (r) and ⋯ Close, Cancel,
 * Copy number), the MilestoneTracker (asked for · authorised · back with us · inspected · outcome, each with its date),
 * then the tabs: Lines (what comes back, autosaved per cell until the goods arrive; a quantity above what was sold is
 * refused at the cell with the numbers), Inspection & decision (each received line graded and given a disposition that
 * sets money, stock and work in one step — per line, or several at once), Replacement & credit (the replacement order,
 * the credit notes Finance drafts and their SDI state, the repairs of the lines), Shipments (goods in with the customer's
 * DDT, goods going back) and Activity (the record's thread and history). Money only with the price grain. Fetches nothing.
 * B-W2b-352 (the W2b parts, `model.depth`): the policy, the deadline and the arrival, the withdrawal and the scan code among
 * the facts; Print the return papers and Bind the return policy in ⋯; the remake asked; a line's split, size exchange and
 * fee on Inspection & decision; Credit without return and the restocking or handling fee on Replacement & credit.
 */
// B-W2b-398: `returnLabels` is the Shipments tab's return labels (its container reads them; the design cases need no session).
// B-TH-259: `thread` is the docked thread (the office's OfficeRecordThread, or a design case's). owr-s2-25: no print form of it (A6).
export function RmaRecordView({ model, actions, thread, returnLabels }: { model: RmaModel; actions?: RmaActions; thread?: ReactNode; returnLabels?: ReactNode }) {
  return (
    <ReturnsMessages>
      <RmaRecord model={model} actions={actions} thread={thread} returnLabels={returnLabels} />
    </ReturnsMessages>
  )
}

function RmaRecord({ model, actions, thread, returnLabels }: { model: RmaModel; actions?: RmaActions; thread?: ReactNode; returnLabels?: ReactNode }) {
  const t = useWords()
  const locale = useLocale()
  const dayWords = useDayWords()
  const { rma, prefix, can } = model
  const tab: RmaTab = model.tab
  const base = returnHref(prefix, rma.id)
  const held = (action: Parameters<typeof returnStep>[0]) => {
    const words = returnStep(action, rma, can, model.offline)
    return words ? say(t, words) : null
  }
  const counts = rmaCounts(rma)
  const depth = model.depth ?? EMPTY_DEPTH
  const papersHeld = printHeld(depth, can, model.offline)
  const bindHeld = policyHeld(depth, can, model.offline)

  // r: Receive goods (the record's key, design kb).
  const keys = useRef({ actions, held: held('receive'), dialog: model.dialog, rma })
  keys.current = { actions, held: held('receive'), dialog: model.dialog, rma }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || event.key !== 'r' || keys.current.dialog) return
      if (keys.current.held) return
      event.preventDefault()
      keys.current.actions?.onDialog?.({ kind: 'receive', draft: receiptDraftOf(keys.current.rma) })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const menuItem = (id: string, label: string, reason: string | null, onSelect: () => void): MenuItemDef => ({ id, label, onSelect, disabled: !!reason, description: reason ?? undefined })
  // owr-buildc-ns8 (no-stops S8): a return the customer asked for waits for our yes — Authorise is the band's primary and Reject… the
  // first of ⋯, only while REQUESTED (every other step says "Authorise or reject the return first" till then).
  const asked = askedForByCustomer(rma)
  const askedWords = asked ? requestedStep(can, model.offline) : null
  const askedHeld = askedWords ? say(t, askedWords) : null
  const next = nextReturnAct(rma, can)
  const moreItems: MenuItemDef[] = [
    ...(asked ? [menuItem('reject', t('action.reject'), askedHeld, () => actions?.onDialog?.({ kind: 'reject', reason: '' }))] : []),
    menuItem('close', t('action.close'), held('close'), () => actions?.onCloseOpen?.()),
    menuItem('cancel', t('action.cancel'), held('cancel'), () => actions?.onDialog?.({ kind: 'cancel', reason: '' })),
    { id: 'sep-depth', separator: true } as MenuItemDef,
    menuItem('papers', t('depth:papers.print'), papersHeld ? say(t, papersHeld) : null, () => actions?.onPrintPapers?.()),
    menuItem('policy', t('depth:policy.bind'), bindHeld ? say(t, bindHeld) : null, () => actions?.onDepthDialog?.({ kind: 'policy', draft: { withdrawal: false, reason: '' }, check: null })),
    { id: 'sep', separator: true } as MenuItemDef,
    { id: 'number', label: t('row.copy'), onSelect: () => actions?.onCopy?.(rma.number) },
    { id: 'link', label: t('record.copyLink'), onSelect: () => actions?.onCopy?.(typeof window === 'undefined' ? base : `${window.location.origin}${base}`) },
  ]

  // B-TH-259: tabs 5 → 4 — Activity went to the docked thread.
  const tabs: TabItem[] = [
    { id: 'lines', label: t('tab.lines'), count: counts.lines, href: `${base}?tab=lines` },
    { id: 'inspection', label: t('tab.inspection'), count: counts.toDecide, href: `${base}?tab=inspection` },
    { id: 'credit', label: t('tab.credit'), href: `${base}?tab=credit` },
    { id: 'shipments', label: t('tab.shipments'), count: counts.shipments, href: `${base}?tab=shipments` },
  ]
  const owner = ownerName(model.people, rma.ownerId, model.me)
  const milestones = rma.tracking.map((step) => ({ id: step.step, label: t(`track.${step.step}`), state: step.state, at: step.at, sub: say(t, trackingWords(step, rma), dayWords) }))

  return (
    <>
      <RecordFrame
        recordType="ReturnAuthorisation"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabelOf', { number: rma.number })}
        thread={thread ?? null}
        defaultWidth={tab === 'lines' ? 'grid' : undefined /* F-SA-263 */}
        record={thread ? { type: 'ReturnAuthorisation', id: rma.id } : undefined /* owr-b-5b (R8): its conversation lives in the office chat panel — no Chat in this band */}
        band={{
          back: <Link href={`${prefix}/sales/returns`}>{t('record.back')}</Link>,
          // owr-b-5b (plan § 3 D12; brief owr-b-5 § 1, row 3; prototype ui.js bandHTML): the design band — ‹ Returns & repairs · the RMA number ·
          // its customer in plain words · ONE pill · Receive goods · ⋯ (today's lines, the shell's Print inside, the Keyboard line with R). The freshness word left the band (W12).
          title: <span className="fw-q-code">{rma.number}</span>,
          // As its parcel says it: "Seed Customer · #4".
          ref: [rma.party?.legalName ?? '—', rma.customerNumber].filter(Boolean).join(' · '),
          status: <ReturnStatusPill status={rma.status} flag />,
          // owr-b-22a (brief owr-b-22 B2, B3): ONE pill, no other chip — its order (a link) and their reference are no state: they moved to
          // the facts below (Order / invoice).
          // No button, and why: what was decided still runs somewhere else.
          meta: next === null && !asked && rma.stillRuns.length > 0 && rma.status === 'INSPECTED' ? <span className="fw-q-hint">{rma.stillRuns.map((run) => t(`runs.${run}`)).join(' ')}</span> : undefined,
          primary: asked ? (
            // owr-buildc-ns8: while the customer's ask waits for our yes, the band's ONE primary is Authorise (Receive goods follows it).
            <Button size="sm" variant="primary" heldReason={askedHeld} onClick={() => actions?.onDialog?.({ kind: 'authorise' })}>
              <Check size={14} aria-hidden /> {t('action.authorise')}
            </Button>
          ) : next === 'receive' ? (
            <Button size="sm" variant="primary" heldReason={held('receive')} aria-keyshortcuts="r" onClick={() => actions?.onDialog?.({ kind: 'receive', draft: receiptDraftOf(rma) })}>
              <PackageCheck size={14} aria-hidden /> {t('action.receive')}
            </Button>
          ) : next && RETURN_STEP_TAB[next] ? (
            RETURN_STEP_TAB[next] === tab ? undefined : (
              <Link className="nds-btn sm primary" href={`${base}?tab=${RETURN_STEP_TAB[next]}`}>
                {t(next === 'inspect' ? 'tab.inspection' : next === 'makeRepair' ? 'inspect.makeRepair' : 'ship.issueDdt')}
              </Link>
            )
          ) : next === 'makeReplacement' ? (
            <Button size="sm" variant="primary" heldReason={held('makeReplacement')} onClick={() => actions?.onDialog?.({ kind: 'replacement', note: '' })}>
              {t('credit.makeReplacement')}
            </Button>
          ) : next === 'close' ? (
            <Button size="sm" variant="primary" heldReason={held('close')} onClick={() => actions?.onCloseOpen?.()}>
              {t('action.close')}
            </Button>
          ) : undefined,
          more: moreItems,
          moreLabel: t('record.more'),
          // PR-14: the record's own key in the band menu's ONE Keyboard line.
          keys: [{ keys: ['R'], label: t('action.receive') }],
          design: true, // owr-b-5b
        }}
      >
        <div className="fw-q-stack">
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={tab} size="sm" overflow="scroll" />
          {/* B-TH-259: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
          {model.offline && <Banner tone="warning" title={t('offline.title')}>{t('offline.body')}</Banner>}
          {model.changedAt && (
            <Banner
              tone="info"
              title={t('record.changed')}
              action={
                <Button size="sm" onClick={() => actions?.onReload?.()}>
                  {t('record.reload')}
                </Button>
              }
            />
          )}
          {model.receipt && (
            <ActLine
              said={model.receipt}
              tone={model.receipt.tone}
              title={say(t, model.receipt.words) ?? ''}
              onSaid={model.receipt.href || staysOpen(STAYS, model.receipt.words) ? undefined : actions?.onDismissReceipt}
              action={
                <span className="fw-q-actions">
                  {model.receipt.href && (
                    <Link className="fw-q-link" href={model.receipt.href}>
                      {t('record.openIt')}
                    </Link>
                  )}
                  <Button size="sm" variant="quiet" onClick={() => actions?.onDismissReceipt?.()}>
                    {t('quality:common.dismiss')}
                  </Button>
                </span>
              }
            />
          )}
          {model.depth && <DepthNotices model={model} depthModel={model.depth} />}
          {(rma.status === 'CANCELLED' || rma.status === 'REJECTED' || rma.status === 'CLOSED') && (
            <Banner tone="info" title={t(`record.final.${rma.status}`)}>
              {rma.statusReason ? returnReasonIn(rma.statusReason, locale) : null}
            </Banner>
          )}
          </RecordNotices>
          <Card padded>
            <MilestoneTracker steps={milestones} label={t('track.label')} />
          </Card>
          <KeyValue
            columns={3}
            items={[
              { label: t('fact.site'), value: rma.site ? `${rma.site.code} · ${rma.site.name}` : '—' },
              // owr-b-22a (B3): its order and their reference, out of the band (the list's "Order / invoice" column).
              ...(rma.salesOrder || rma.customerRef
                ? [
                    {
                      label: t('col.order'),
                      value: (
                        <>
                          {rma.salesOrder && (
                            <Link className="fw-q-link fw-q-code" href={`${prefix}/sales/orders/${encodeURIComponent(rma.salesOrder.id)}`}>
                              {rma.salesOrder.number}
                            </Link>
                          )}
                          {rma.salesOrder && rma.customerRef ? ' · ' : null}
                          {rma.customerRef ? t('row.theirRef', { ref: rma.customerRef }) : null}
                        </>
                      ),
                    },
                  ]
                : []),
              { label: t('fact.due'), value: rma.goodsDueBy ? dayWords(rma.goodsDueBy) : '—' },
              { label: t('fact.freight'), value: rma.policy.freightPaidByNow ? t(`freight.now.${rma.policy.freightPaidByNow}`) : rma.policy.freightPaidBy === 'BY_CAUSE' ? t('freight.byCauseOpen') : '—' },
              { label: t('fact.owner'), value: owner ? ('key' in owner ? t(owner.key) : owner.name) : '—' },
              ...(can.price ? [{ label: t('fact.credit'), value: <Money minor={rma.creditTotal} currency={rma.currency} /> }] : []),
              ...(model.depth ? depthFacts(t, dayWords, model.depth) : []),
            ]}
          />
          {tab === 'lines' && <LinesTab model={model} actions={actions} />}
          {tab === 'inspection' && <InspectionTab model={model} actions={actions} />}
          {tab === 'credit' && <CreditTab model={model} actions={actions} />}
          {tab === 'shipments' && <ShipmentsTab model={model} actions={actions} returnLabels={returnLabels} />}
        </div>
      </RecordFrame>
      <RmaDialogs model={model} actions={actions} />
      {model.depth && <DepthDialogs model={model} depthModel={model.depth} actions={actions} />}
      {model.close && <CloseReturnModal model={model.close} actions={actions} />}
      {model.newRepair && <NewRepairModal model={model.newRepair} prefix={prefix} actions={actions} />}
      {model.addLines && <AddLinesModal model={model} add={model.addLines} actions={actions} />}
    </>
  )
}

// ---- Lines ----------------------------------------------------------------------------------------------------------------

function LinesTab({ model, actions }: { model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const locale = useLocale()
  const { rma, can } = model
  const editHeld = returnStep('editLines', rma, can, model.offline)
  const editable = editHeld === null
  const latest = useRef({ actions, model })
  latest.current = { actions, model }
  const marksKey = JSON.stringify(model.marks)
  const reasonsKey = (model.reasons ?? []).map((reason) => reason.code).join(',')
  const columns = useMemo<ColDef<ReturnLine>[]>(() => {
    const now = () => latest.current
    const Mark = ({ id, field }: { id: string; field: string }) => {
      const mark = now().model.marks[`${id}:${field}`]
      if (!mark || mark.state === 'saved') return null
      return mark.state === 'refused' ? (
        <span className="fw-rr-refused" role="img" aria-label={say(t, mark.words ?? { key: 'refusal.invalid' })} title={say(t, mark.words ?? { key: 'refusal.invalid' })}>
          !
        </span>
      ) : (
        <CellSaveMark state="saving" />
      )
    }
    const papersOf = (line: ReturnLine) => [line.order ? `${line.order.number}/${line.order.lineSeq}` : null, line.invoice?.number ? `${line.invoice.number}/${line.invoice.lineSeq}` : null].filter(Boolean).join(' · ')
    const LineCell = ({ data }: ICellRendererParams<ReturnLine>) =>
      data ? (
        <span className="fw-q-cell">
          <span className="fw-q-num">{data.seq}</span>
          <span className="fw-q-hint fw-q-code fw-rr-ellipsis" title={papersOf(data)}>{papersOf(data)}</span>
        </span>
      ) : null
    const GarmentCell = ({ data }: ICellRendererParams<ReturnLine>) =>
      data ? (
        <span className="fw-q-cell">
          <span className="fw-rr-ellipsis" title={data.description}>
            {garmentOf(data) || data.description}
          </span>
          <span className="fw-q-hint fw-rr-ellipsis">{data.ppe ? t('line.ppe') : data.description}</span>
        </span>
      ) : null
    const SerialCell = ({ data }: ICellRendererParams<ReturnLine>) => (data ? <span className="fw-q-code">{data.serial ?? data.batchNumber ?? '—'}</span> : null)
    const QuantityCell = ({ data }: ICellRendererParams<ReturnLine>) =>
      data ? (
        <span className="fw-rr-cell-edit">
          <span className="fw-q-num">{data.quantity}</span>
          <Mark id={data.id} field="quantity" />
        </span>
      ) : null
    const ReasonCell = ({ data }: ICellRendererParams<ReturnLine>) => {
      if (!data) return null
      const words = data.reason ? (locale === 'it' ? data.reason.labelIt : data.reason.labelEn) : data.reasonCode
      const current = now()
      if (!editable || !current.model.reasons)
        return (
          <span className="fw-q-cell">
            <span className="fw-rr-ellipsis">{words}</span>
            <NoteAndWish line={data} />
          </span>
        )
      const items: MenuItemDef[] = current.model.reasons.map((reason) => ({ id: reason.code, label: locale === 'it' ? reason.labelIt : reason.labelEn, checked: reason.code === data.reasonCode, onSelect: () => current.actions?.onReason?.(data.id, reason.code) }) as MenuItemDef)
      return (
        <span className="fw-rr-cell-edit">
          <span className="fw-q-cell">
            <Menu label={words} items={items} triggerProps={{ 'aria-label': t('line.changeReason', { seq: data.seq }) }} />
            <NoteAndWish line={data} />
          </span>
          <Mark id={data.id} field="reasonCode" />
        </span>
      )
    }
    const PriceCell = ({ data }: ICellRendererParams<ReturnLine>) =>
      data ? (
        <span className="fw-q-cell">
          <span className="fw-q-num">{data.unitPrice ?? '—'}</span>
          <span className="fw-q-hint">{data.discountPct && data.discountPct !== '0' ? t('line.discount', { pct: data.discountPct }) : ''}</span>
        </span>
      ) : null
    const ReceivedCell = ({ data }: ICellRendererParams<ReturnLine>) => (data ? <span className="fw-q-num">{data.receivedQuantity}</span> : null)
    const column = (colId: string, header: string, cellRenderer: ColDef<ReturnLine>['cellRenderer'], size: { flex?: number; minWidth?: number; width?: number; maxWidth?: number }): ColDef<ReturnLine> => ({ colId, headerName: header, cellRenderer, sortable: false, ...size })
    return [
      column('line', t('line.col.line'), LineCell, { flex: 0.8, minWidth: 120 }),
      column('garment', t('line.col.garment'), GarmentCell, { flex: 1.6, minWidth: 190 }),
      column('serial', t('line.col.serial'), SerialCell, { flex: 0.8, minWidth: 110 }),
      {
        ...column('quantity', t('line.col.quantity'), QuantityCell, { flex: 0.5, minWidth: 90 }),
        ...(editable ? { editable: true, cellEditor: 'agTextCellEditor', cellEditorParams: { maxLength: 6 } } : {}),
        valueGetter: (params) => (params.data ? String(params.data.quantity) : ''),
        valueSetter: (params) => {
          if (params.data) latest.current.actions?.onQuantity?.(params.data.id, String(params.newValue ?? ''))
          return false
        },
      },
      column('reason', t('line.col.reason'), ReasonCell, { flex: 1.3, minWidth: 170 }),
      ...(can.price ? [column('price', t('line.col.price'), PriceCell, { flex: 0.8, minWidth: 110 })] : []),
      // owr-gh-c-visual-p3 (V02-P27): the head "Received" whole beside its menu button (it read "Recei…" at 98 px).
      column('received', t('line.col.received'), ReceivedCell, { flex: 0.6, minWidth: 120 }),
      actionsColumn<ReturnLine>({
        items: (data) => {
          const current = now()
          const only = current.model.rma.lines.length <= 1
          const reason = !editable ? say(t, editHeld) : only ? t('held.lastLine') : null
          return [{ id: 'remove', label: t('line.remove'), onSelect: () => current.actions?.onRemoveLine?.(data.id), disabled: !!reason, description: reason ?? undefined }]
        },
        menuLabel: (data) => t('line.menu', { seq: data.seq }),
      }),
    ]
    // The marks and the reasons redraw the cells.
  }, [t, locale, editable, can.price, marksKey, reasonsKey])

  return (
    <div className="fw-q-stack">
      {!editable && editHeld && <Banner tone="info" title={t('lines.readOnly', { why: say(t, editHeld) })} />}
      {/* What the customer shows of each garment: before anybody says yes or no. */}
      <PhotosOfLines model={model} />
      <WhichGarments model={model} actions={actions} />
      {/* B-W2b-16: more lines on an open return, picked from what the customer may still send back. */}
      <div className="fw-rr-lines-head">
        {editable && <p className="fw-q-hint">{t('lines.editHint')}</p>}
        <span className="grow" />
        <Button size="sm" heldReason={editHeld ? say(t, editHeld) : null} onClick={() => actions?.onAddLinesOpen?.()}>
          {t('addLines.open')}
        </Button>
      </div>
      <ListFrame<ReturnLine>
        label={t('lines.table')}
        rows={rma.lines}
        rowId={(line) => line.id}
        columns={columns}
        count={t('lines.count', { count: rma.lines.length })}
        listKey={null}
        state={rma.lines.length === 0 ? <EmptyState title={t('lines.empty')} /> : undefined}
      />
    </div>
  )
}

/** The photos of the return and of each line, over the table; nothing where nobody sent one. */
function PhotosOfLines({ model }: { model: RmaModel }) {
  const t = useWords()
  if (!model.photosOf) return null
  const nameOf = (line: ReturnLine) => `${t('inspect.line', { seq: line.seq })} · ${garmentOf(line) || line.description}`
  return (
    <div className="fw-rr-lines-photos">
      {model.photosOf(null)}
      {model.rma.lines
        .filter((line) => line.photos > 0)
        .map((line) => (
          <section key={line.id} className="fw-rr-line-photos" aria-label={nameOf(line)}>
            <strong>{nameOf(line)}</strong>
            {line.reasonNote ? <span className="fw-q-hint">“{line.reasonNote}”</span> : null}
            {model.photosOf!(line)}
          </section>
        ))}
    </div>
  )
}

// ---- Inspection & decision -----------------------------------------------------------------------------------------------

function InspectionTab({ model, actions }: { model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const { rma, can } = model
  const received = rma.lines.filter((line) => line.receivedQuantity > 0)
  const decideHeld = returnStep('decide', rma, can, model.offline)
  const inspectHeld = returnStep('inspect', rma, can, model.offline)
  const drafted = received.filter((line) => line.disposition === null && model.decisions[line.id]?.disposition)
  const draftProblems = decisionDraftProblems(model.decisions, received, can.price)
  const previewProblems = previewProblemsOf(model.decisionPreview, received)
  const allHeld = decideHeld ? say(t, decideHeld) : drafted.length === 0 ? t('decide.pickFirst') : model.dialogBusy ? t('quality:common.working') : draftProblems[0] ? say(t, draftProblems[0]) : previewProblems[0] ? say(t, previewProblems[0]) : null
  const ungraded = received.filter((line) => line.grade === null && line.disposition === null)

  if (received.length === 0)
    return (
      <Card padded>
        <EmptyState title={t('inspect.empty')} description={t('inspect.emptyBody')} />
      </Card>
    )
  return (
    <div className="fw-q-stack">
      <div className="fw-q-head">
        <p className="fw-q-hint">{t('inspect.intro')}</p>
        <span className="fw-q-actions">
          {/* A button stands here only while there is something for it to do. */}
          {ungraded.length > 0 && (
            <Button size="sm" heldReason={inspectHeld ? say(t, inspectHeld) : null} onClick={() => actions?.onDialog?.({ kind: 'grade', lines: ungraded.map(gradeDraftOf) })}>
              {t('inspect.grade', { count: ungraded.length })}
            </Button>
          )}
          {received.some((line) => line.disposition === null) && (
            <Button size="sm" variant="primary" heldReason={allHeld} onClick={() => actions?.onDecide?.(drafted.map((line) => line.id))}>
              {model.dialogBusy ? <Spinner size={12} /> : null} {drafted.length === 0 ? t('decide.none') : t('decide.all', { count: drafted.length })}
            </Button>
          )}
        </span>
      </div>
      {drafted.length > 0 && <Banner tone="info" title={t('decide.stays')} />}
      {model.dialogProblem && model.dialog === null && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
      {received.map((line) => (
        <InspectionLine key={line.id} line={line} model={model} actions={actions} decideHeld={decideHeld} inspectHeld={inspectHeld} />
      ))}
    </div>
  )
}

function InspectionLine({ line, model, actions, decideHeld, inspectHeld }: { line: ReturnLine; model: RmaModel; actions?: RmaActions; decideHeld: Words | null; inspectHeld: Words | null }) {
  const t = useWords()
  const { can } = model
  const draft = model.decisions[line.id] ?? { disposition: '', outcome: '', credit: '' }
  const preview = model.decisionPreview?.lines.find((entry) => entry.lineId === line.id) ?? null
  const decided = line.disposition !== null
  const outcomes = outcomesFor(draft.disposition)
  const outcome = outcomeOf(draft, line)
  const option = preview?.options.find((entry) => entry.disposition === draft.disposition)
  const effect = decided
    ? effectOf({ disposition: line.disposition!, goodsOutcome: line.goodsOutcome, creditAmount: line.creditAmount, place: line.stock[0]?.locationCode ?? null })
    : draft.disposition
      ? effectOf({ disposition: draft.disposition, goodsOutcome: preview?.goodsOutcome ?? outcome, creditAmount: preview?.creditAmount ?? null, place: preview?.place?.code ?? null, ours: preview?.ours })
      : []
  // What stands in the way is said on the line itself, in place of what would happen; the button "Decide" says it too.
  const problems = decided || !preview ? [] : previewProblemsOf({ lines: [preview] }, [line])
  // One repair for each piece: made ones stand here with their number, and the button stays only while a piece has none.
  const made = (model.repairs.items ?? []).filter((repair) => repair.returnLineId === line.id && repair.stage !== 'CANCELLED')
  const repairNeeded = decided && line.followUp === 'REPAIR_ORDER' && made.length < line.receivedQuantity
  const sizes = model.depth?.outcomes.value?.lines.find((entry) => entry.id === line.id)?.exchange.sizes ?? []
  const repairHeld = !can.repairsManage ? t('held.right.repairsManage') : model.offline ? t('held.offline') : null
  return (
    <Section
      title={
        <>
          {t('inspect.line', { seq: line.seq })} · {garmentOf(line) || line.description}
        </>
      }
      sub={t('inspect.receivedOf', { received: line.receivedQuantity, count: line.quantity })}
      actions={
        repairNeeded ? (
          <Button size="sm" heldReason={repairHeld} onClick={() => actions?.onMakeRepair?.(line.id)}>
            <Wrench size={14} aria-hidden /> {t('inspect.makeRepair')}
          </Button>
        ) : line.grade !== null && !decided && !inspectHeld ? (
          <Button size="sm" onClick={() => actions?.onDialog?.({ kind: 'grade', lines: [gradeDraftOf(line)] })}>
            {t('inspect.change')}
          </Button>
        ) : undefined
      }
    >
      <div className="fw-q-stack">
        <CustomerSaid line={line} asked={askedByCustomer(model.rma)} />
        {line.photos > 0 ? model.photosOf?.(line) : null}
        {line.safety && !line.asksWhich && <Banner tone="warning" title={noFaultOpens(line) && !decided ? `${t('inspect.safety')} ${t('inspect.safetyOut')}` : t('inspect.safety')} />}
        <WhichGarment line={line} model={model} actions={actions} />
        <KeyValue
          columns={3}
          items={[
            { label: t('inspect.grade1'), value: line.grade ? t(`grade.${line.grade}`) : t('inspect.notGraded') },
            { label: t('inspect.cause'), value: line.cause ? t(`cause.${line.cause}`) : '—' },
            { label: t('inspect.condition'), value: line.conditionNote ?? '—' },
            { label: t('inspect.photos'), value: t('inspect.photoCount', { count: line.photos }) },
            { label: t('inspect.suggested'), value: line.suggestedOutcome ? t(`outcome.${line.suggestedOutcome}`) : '—' },
          ]}
        />
        {line.restockHeld && !decided && <p className="fw-q-hint">{t(line.safety ? 'decide.held.safety' : line.ppe ? 'decide.held.ppeRestock' : 'decide.held.restock')}</p>}
        {decided ? (
          <div className="fw-q-stack">
            <p>
              <strong>{t(`disposition.${line.disposition}`)}</strong>
              {line.goodsOutcome ? ` · ${t(`outcome.${line.goodsOutcome}`)}` : ''}
              {can.price && typeof line.creditAmount === 'number' && line.creditAmount > 0 ? (
                <>
                  {' · '}
                  <Money minor={line.creditAmount} currency={line.currency} />
                </>
              ) : null}
            </p>
            {line.goodsOutcome === 'QUARANTINE' && <p className="fw-q-hint">{t('decide.quarantineNext')}</p>}
            {made.length > 0 ? (
              <ul className="fw-q-lines">
                {made.map((repair) => (
                  <li key={repair.id}>
                    <Link className="fw-q-link fw-q-code" href={repairHref(model.prefix, repair.id)}>
                      {repair.number}
                    </Link>{' '}
                    <RepairStagePill stage={repair.stage} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fw-q-hint">{effect.map((words) => say(t, words)).join('; ')}</p>
            )}
            {line.stock.length > 0 && <p className="fw-q-hint">{t('inspect.stockMoved', { place: line.stock.map((move) => move.locationCode ?? '—').join(', '), quantity: line.stock[0]!.quantity })}</p>}
          </div>
        ) : decideHeld && decideHeld.key.startsWith('held.right') ? (
          <p className="fw-q-hint">{say(t, decideHeld)}</p>
        ) : (
          <div className="fw-rr-decision">
            <span className="fw-q-hint">{t('decide.hint')}</span>
            <label className="fw-q-cell">
              <span className="fw-q-hint">{t('decide.disposition')}</span>
              <Select value={draft.disposition} disabled={!!decideHeld} onChange={(event) => actions?.onDecision?.(line.id, { disposition: event.target.value as never, outcome: '', credit: '' })} aria-label={t('decide.dispositionOf', { seq: line.seq })}>
                <option value="">{t('decide.pick')}</option>
                {pickableFor(line).map((value) => (
                  <option key={value} value={value}>
                    {t(`disposition.${value}`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="fw-q-cell">
              <span className="fw-q-hint">{t('decide.outcome')}</span>
              <Select value={outcome ?? ''} disabled={!!decideHeld || outcomes.length <= 1} onChange={(event) => actions?.onDecision?.(line.id, { outcome: event.target.value as never })} aria-label={t('decide.outcomeOf', { seq: line.seq })}>
                {outcomes.length === 0 && <option value="">—</option>}
                {outcomes.map((value) => {
                  const heldKey = outcomeHeldKey(value, draft.disposition === 'OURS' ? { ...line, kind: 'SOLD' } : line, option?.outcomes.find((entry) => entry.outcome === value)?.held ?? null)
                  return (
                    <option key={value} value={value} disabled={!!heldKey}>
                      {t(`outcome.${value}`)}
                      {heldKey ? ` — ${t(heldKey)}` : ''}
                    </option>
                  )
                })}
              </Select>
            </label>
            {draft.disposition === 'OURS' && (
              <label className="fw-q-cell">
                <span className="fw-q-hint">{t('decide.label')}</span>
                <Input value={draft.garment ?? ''} maxLength={120} disabled={!!decideHeld} onChange={(event) => actions?.onDecision?.(line.id, { garment: event.target.value, counted: undefined })} aria-label={t('decide.labelOf', { seq: line.seq })} />
                {preview?.garment ? <span className="fw-q-hint">{t('decide.labelIs', { code: preview.garment.code, name: preview.garment.name, colour: preview.garment.colour, size: preview.garment.size })}</span> : null}
              </label>
            )}
            {draft.disposition === 'OURS' && preview?.ours?.asksCounted && (
              <label className="fw-q-cell">
                <span className="fw-q-hint">{t('decide.counted.ask')}</span>
                <Select
                  value={draft.counted === undefined ? '' : String(draft.counted)}
                  disabled={!!decideHeld}
                  onChange={(event) => actions?.onDecision?.(line.id, { counted: event.target.value === '' ? undefined : event.target.value === 'true' })}
                  aria-label={t('decide.counted.askOf', { seq: line.seq })}
                >
                  <option value="">{t('decide.pick')}</option>
                  <option value="true">{t('decide.counted.yes')}</option>
                  <option value="false">{t('decide.counted.no')}</option>
                </Select>
              </label>
            )}
            {draft.disposition === 'SIZE_EXCHANGE' && (
              <label className="fw-q-cell">
                <span className="fw-q-hint">{t('depth:exchange.size')}</span>
                <Select value={draft.exchangeSize ?? ''} disabled={!!decideHeld || sizes.length === 0} onChange={(event) => actions?.onDecision?.(line.id, { exchangeSize: event.target.value })} aria-label={t('depth:exchange.sizeOf', { seq: line.seq })}>
                  <option value="">{sizes.length === 0 ? t('depth:exchange.noSizes') : t('depth:exchange.pick')}</option>
                  {sizes.map((size) => (
                    <option key={size} value={size}>
                      {sized(size)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {can.price ? (
              <label className="fw-q-cell">
                <span className="fw-q-hint">{t('decide.credit')}</span>
                <Input inputMode="decimal" value={draft.credit} disabled={!!decideHeld || !draft.disposition} placeholder={option?.defaultCredit !== undefined ? minorText(option.defaultCredit) : minorText(typeof line.receivedValue === 'number' && draft.disposition === 'CREDIT_ONLY' ? line.receivedValue : 0)} onChange={(event) => actions?.onDecision?.(line.id, { credit: event.target.value })} aria-label={t('decide.creditOf', { seq: line.seq })} />
              </label>
            ) : (
              // F-CP-160: a credit-only line is a price holder's decision (Decide waits in the same words).
              <span className="fw-q-hint">{t(creditsBlind(draft, can.price) ? BLIND_PRICE_KEY : 'decide.creditNoGrain')}</span>
            )}
          </div>
        )}
        <GoodsPlace line={line} model={model} actions={actions} />
        <RestockWhy line={line} model={model} actions={actions} />
        {!decided && draft.disposition && (
          <p className="fw-q-hint" aria-live="polite">
            {model.decisionPreviewing ? <Spinner size={12} /> : null} {problems.length > 0 ? <strong>{problems.map((words) => say(t, words)).join(' ')}</strong> : effect.map((words) => say(t, words)).join('; ')}
          </p>
        )}
        {!decided && draft.disposition === 'REPLACE' && line.kind === 'FREE' && <p className="fw-q-hint">{t('decide.replaceFree')}</p>}
        {!decided && draft.disposition === 'REPAIR' && <p className="fw-q-hint">{t('decide.repairNext')}</p>}
        {model.depth && <LineDepth lineId={line.id} model={model} depthModel={model.depth} actions={actions} />}
        {/* B-W2b-368: a Remake decided or drafted — the unit, its revision, Make the remake order. */}
        {model.remakeLine?.(line.id, line.disposition ?? draft.disposition)}
      </div>
    </Section>
  )
}

// ---- Replacement & credit -------------------------------------------------------------------------------------------------

function CreditTab({ model, actions }: { model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const { rma, can, prefix } = model
  const replacementHeld = returnStep('makeReplacement', rma, can, model.offline)
  const credit = model.credit.value
  const creditHeld = !can.invoicesManage ? t('held.right.invoicesManage') : model.offline ? t('held.offline') : !credit ? t('quality:common.loading') : credit.toCredit.length === 0 ? t('credit.nothingToCredit') : null
  // One edit path (lead decision, B-W2a-83): the credit note is made ONLY in Finance, in B-W2a-80's dialog over this return.
  const creditHref = `${prefix}/finance/invoices?return=${encodeURIComponent(rma.id)}`
  return (
    <div className="fw-q-two">
      <Section
        title={t('credit.replacement')}
        sub={t('credit.replacementSub')}
        actions={
          !rma.replacementOrder ? (
            <Button size="sm" heldReason={replacementHeld ? say(t, replacementHeld) : null} onClick={() => actions?.onDialog?.({ kind: 'replacement', note: '' })}>
              {t('credit.makeReplacement')}
            </Button>
          ) : undefined
        }
      >
        {rma.replacementOrder ? (
          <p>
            <Link className="fw-q-link fw-q-code" href={`${prefix}/sales/orders/${encodeURIComponent(rma.replacementOrder.id)}`}>
              {rma.replacementOrder.number}
            </Link>{' '}
            <span className="fw-q-hint">{t('credit.replacementState', { status: t(`orderStatus.${rma.replacementOrder.status}`) })}</span>
          </p>
        ) : (
          <p className="fw-q-hint">{t('credit.noReplacement')}</p>
        )}
      </Section>

      <Section
        title={t('credit.notes')}
        sub={t('credit.notesSub')}
        actions={
          can.invoicesView ? (
            creditHeld ? (
              <Button size="sm" heldReason={creditHeld}>
                {t('credit.makeInFinance')}
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link href={creditHref}>{t('credit.makeInFinance')}</Link>
              </Button>
            )
          ) : undefined
        }
      >
        {!can.invoicesView ? (
          <p className="fw-q-hint">{t('held.right.invoicesView')}</p>
        ) : model.credit.problem ? (
          <Banner tone="warning" title={t(model.credit.problem)} />
        ) : !credit ? (
          <p className="fw-q-loading" role="status">
            <Spinner size={12} /> {t('quality:common.loading')}
          </p>
        ) : (
          <div className="fw-q-stack">
            {credit.creditNotes.length === 0 ? (
              <p className="fw-q-hint">{t('credit.none')}</p>
            ) : (
              <SummaryTable
                label={t('credit.notes')}
                columns={[t('credit.col.number'), t('credit.col.state'), t('credit.col.credits'), ...(can.price ? [t('credit.col.amount')] : [])]}
                rows={credit.creditNotes.map((note) => ({
                  id: note.id,
                  cells: [
                    <Link key="n" className="fw-q-link fw-q-code" href={`${prefix}/finance/invoices/${encodeURIComponent(note.id)}`}>
                      {note.number ?? t('credit.draft')}
                    </Link>,
                    t(`sdi.${note.status}`),
                    note.creditOfNumber ?? '—',
                    ...(can.price ? [<Money key="a" minor={note.grossTotal} currency={note.currency} />] : []),
                  ],
                }))}
                stackOnPhone
              />
            )}
            {credit.toCredit.length > 0 && <p className="fw-q-hint">{t('credit.toCredit', { count: credit.toCredit.length })}</p>}
            {credit.notCredited.length > 0 && (
              <ul className="fw-q-lines">
                {credit.notCredited.map((entry) => (
                  <li key={entry.lineId} className="fw-q-hint">
                    {t('credit.skip', { seq: entry.seq, why: t(`credit.skipCode.${entry.code}`) })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Section>

      <Section title={t('credit.repairs')} sub={t('credit.repairsSub')}>
        {!can.repairsView ? (
          <p className="fw-q-hint">{t('held.right.repairsView')}</p>
        ) : model.repairs.problem ? (
          <Banner tone="warning" title={t(model.repairs.problem)} />
        ) : !model.repairs.items ? (
          <p className="fw-q-loading" role="status">
            <Spinner size={12} /> {t('quality:common.loading')}
          </p>
        ) : model.repairs.items.length === 0 ? (
          <p className="fw-q-hint">{t('credit.noRepairs')}</p>
        ) : (
          <ul className="fw-q-lines">
            {model.repairs.items.map((repair) => (
              <li key={repair.id}>
                <Link className="fw-q-link fw-q-code" href={repairHref(prefix, repair.id)}>
                  {repair.number}
                </Link>{' '}
                <RepairStagePill stage={repair.stage} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {model.depth && <CreditWithoutReturnSection model={model} depthModel={model.depth} actions={actions} />}
      {model.depth && <FeeSection model={model} depthModel={model.depth} actions={actions} />}
    </div>
  )
}

// ---- Shipments ------------------------------------------------------------------------------------------------------------

function ShipmentsTab({ model, actions, returnLabels }: { model: RmaModel; actions?: RmaActions; returnLabels?: ReactNode }) {
  const t = useWords()
  const { rma, can, prefix } = model
  const ddtHeld = returnStep('issueReturnDdt', rma, can, model.offline)
  const nothing = rma.receipts.length === 0 && rma.ddts.live.length === 0 && rma.ddts.cancelled.length === 0 && !rma.replacementOrder
  return (
    <div className="fw-q-stack">
      <div className="fw-q-head">
        <p className="fw-q-hint">{t('ship.intro')}</p>
        <Button size="sm" heldReason={ddtHeld ? say(t, ddtHeld) : null} onClick={() => actions?.onDialog?.({ kind: 'ddt', draft: { transportBy: 'CARRIER', carrier: '', packages: '1', weight: '', appearance: '', freight: '', remarks: '' }, preview: null, previewing: false })}>
          {t('ship.issueDdt')}
        </Button>
      </div>
      {nothing ? (
        <Card padded>
          <EmptyState title={t('ship.empty')} description={t('ship.emptyBody')} />
        </Card>
      ) : (
        <SummaryTable
          label={t('ship.table')}
          columns={[t('ship.col.what'), t('ship.col.when'), t('ship.col.document'), t('ship.col.detail')]}
          rows={[
            ...rma.receipts.map((receipt) => ({
              id: receipt.id,
              cells: [
                t('ship.in'),
                <InstantText key="w" value={receipt.receivedAt} />,
                receipt.customerDdtNumber ? t('ship.customerDdt', { number: receipt.customerDdtNumber }) : t('ship.noCustomerDdt'),
                [t('ship.parcels', { count: receipt.parcels }), t(`parcel.${receipt.parcelCondition}`), receipt.carrierName, receipt.trackingNumber ? t('ship.tracking', { number: receipt.trackingNumber }) : null].filter(Boolean).join(' · '),
              ],
            })),
            ...rma.ddts.live.map((ddt) => ({ id: ddt.id, cells: [t('ship.out'), '—', t('ship.returnDdt', { number: ddt.number }), t('ship.lines', { count: ddt.lineIds.length })] })),
            ...rma.ddts.cancelled.map((ddt) => ({ id: ddt.id, cells: [t('ship.outCancelled'), '—', t('ship.returnDdt', { number: ddt.number }), t('ship.cancelled')] })),
            ...(rma.replacementOrder
              ? [
                  {
                    id: rma.replacementOrder.id,
                    cells: [
                      t('ship.replacement'),
                      '—',
                      <Link key="o" className="fw-q-link fw-q-code" href={`${prefix}/sales/orders/${encodeURIComponent(rma.replacementOrder.id)}?tab=shipments`}>
                        {rma.replacementOrder.number}
                      </Link>,
                      t('ship.replacementHint'),
                    ],
                  },
                ]
              : []),
          ]}
          stackOnPhone
        />
      )}
      {/* B-W2b-398 (TK1:01): the carrier labels of the goods coming back (made now, or offered by a link). */}
      {returnLabels}
    </div>
  )
}
