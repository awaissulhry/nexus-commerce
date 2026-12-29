'use client'

import { unitShort } from '@nexus/factory-domain/product/units/words'
import { useMemo, useState } from 'react'
import { CheckCircle2, PackageCheck, Printer, Scissors, Undo2, Unlock, XCircle } from 'lucide-react' // F-OP-114: PauseCircle went with Put on hold
import { Banner, EmptyState, Field, SummaryTable } from '@nexus/ui/components'
import { SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Checkbox, Input, RadioCard, Select, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal, StepUpModal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { PickList, WorkOrder, WorkOrderBundles } from '../../../_shared/api'
import { quantityText } from '../../../_shared/model'
import { SPLIT_REASONS, type SplitReason } from '../api'
import {
  cuttingRows,
  DAILY_NAMESPACE,
  finishRows,
  hideHeld,
  pickRows,
  releaseCheckPhrase,
  releaseHoldHeld,
  reportCells,
  reportHeld,
  splitAskHeld,
  TAKE_BACK_REASON_MAX, // owr-s4-ns-s9
  takeBackGoHeld, // owr-s4-ns-s9
  takeBackLines, // owr-s4-ns-s9
  type AvailableHide,
  type DailyActions,
  type DailyModel,
} from '../model'
import { day, say } from './DailyParts'
import '../daily.css'
// F-OP-114: Put on hold and Release the hold live in lib/production/work-order-acts (one copy for every page that holds a work order).
import { HoldDialog as SharedHoldDialog, LiftHoldDialog as SharedLiftHoldDialog } from '../../../../../lib/production/work-order-acts/view/HoldDialog'
import { sized } from '../../../../../lib/size'

/**
 * The work order's W2a dialogs (B-W2a-46; DS Modal: Esc closes, the focus returns to the opener): Put on hold (wo-hold:
 * a HOLD reason, the note it asks for; the floor refuses the work and shows the reason), Release the hold (the hold's
 * checks in words, the statement where the floor names stations, the office's step-up), Report finished to stock
 * (wo-finish: per size what can go now), Reserve leather (wo-leather "the Find hides dialog": the list frame of the
 * material's hides, a hide another demand holds or that is not released cannot be ticked, with why), Split bundle
 * (bd-split: garments into a child bundle with its own ticket) and Print (the pick list, the cutting list).
 */
export function DailyDialogs({ workOrder, daily, actions, pick, bundles }: { workOrder: WorkOrder; daily: DailyModel; actions?: DailyActions; pick: PickList | null; bundles: WorkOrderBundles | null }) {
  const t = useT(DAILY_NAMESPACE)
  const dialog = daily.dialog
  const step = (
    <StepUpModal
      open={daily.stepUp.open}
      title={t('stepUp.title')}
      sentence={daily.stepUp.sentence ? t(daily.stepUp.sentence) : ''}
      busy={daily.stepUp.busy}
      error={daily.stepUp.problem ? t(daily.stepUp.problem) : null}
      onSubmit={(code) => actions?.onStepUp?.(code)}
      onClose={() => actions?.onCancelStepUp?.()}
      confirmLabel={t('stepUp.confirm')}
    />
  )
  if (!dialog) return step
  return (
    <>
      {dialog.kind === 'hold' && <HoldDialog numbers={dialog.numbers} workOrderIds={dialog.workOrderIds} daily={daily} actions={actions} />}
      {dialog.kind === 'releaseHold' && <ReleaseHoldDialog holdId={dialog.holdId} daily={daily} actions={actions} />}
      {/* F-PR-05b */}
      {dialog.kind === 'liftHold' && <LiftHoldDialog holdId={dialog.holdId} daily={daily} actions={actions} />}
      {dialog.kind === 'finish' && <FinishDialog workOrder={workOrder} daily={daily} actions={actions} />}
      {/* owr-s4-ns-s9 (no-stops S9) */}
      {dialog.kind === 'takeBack' && <TakeBackDialog reportId={dialog.reportId} daily={daily} actions={actions} />}
      {dialog.kind === 'reserve' && <ReserveDialog workOrder={workOrder} itemId={dialog.itemId} itemColourId={dialog.itemColourId} daily={daily} actions={actions} />}
      {dialog.kind === 'split' && <SplitDialog bundleId={dialog.bundleId} bundles={bundles} daily={daily} actions={actions} />}
      {dialog.kind === 'print' && <PrintDialog what={dialog.what} workOrder={workOrder} pick={pick} bundles={bundles} actions={actions} />}
      {step}
    </>
  )
}

function Footer({ onCancel, children }: { onCancel: () => void; children?: React.ReactNode }) {
  const t = useT(DAILY_NAMESPACE)
  return (
    <>
      <span className="grow" />
      <Button size="sm" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
      {children}
    </>
  )
}

function Problem({ daily }: { daily: DailyModel }) {
  const t = useT(DAILY_NAMESPACE)
  return daily.problem ? <Banner tone="danger" title={say(t, daily.problem) ?? ''} /> : null
}

/** ⌘↵ in a dialog's form runs its main action when it may go. */
const submitKeys = (go: (() => void) | null) => (event: React.KeyboardEvent) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && go) {
    event.preventDefault()
    go()
  }
}

// ---- Put on hold ----------------------------------------------------------------------------------------------------------------

// F-OP-114: ONE Put on hold dialog — lib/production/work-order-acts (the order page's row ⋯ draws the same); this page hands it its parts.
export function HoldDialog({ numbers, workOrderIds, daily, actions }: { numbers: string[]; workOrderIds: string[]; daily: DailyModel; actions?: DailyActions }) {
  return <SharedHoldDialog numbers={numbers} workOrderIds={workOrderIds} parts={holdPartsOf(daily)} onCancel={() => actions?.onDialog?.(null)} onPlace={actions?.onPlaceHold} />
}

/** F-OP-114: what the shared hold dialogs draw, from this page's model. */
const holdPartsOf = (daily: DailyModel) => ({ reasons: daily.reasons, can: daily.can, busy: daily.busy, problem: daily.problem, productionHolds: daily.productionHolds ?? null, draft: daily.draft ?? null })

// ---- F-PR-05b: Release a plain hold (ours, or the customer's accepted pause): why, in one line; workorders.hold ---------------------

// F-OP-114: ONE Release the hold dialog (lib/production/work-order-acts).
function LiftHoldDialog({ holdId, daily, actions }: { holdId: string; daily: DailyModel; actions?: DailyActions }) {
  return <SharedLiftHoldDialog holdId={holdId} parts={holdPartsOf(daily)} onCancel={() => actions?.onDialog?.(null)} onLift={actions?.onLiftHold} onRetry={() => actions?.onRetry?.('productionHolds')} />
}
// ---- end F-PR-05b

// ---- Release the hold -----------------------------------------------------------------------------------------------------------

function ReleaseHoldDialog({ holdId, daily, actions }: { holdId: string; daily: DailyModel; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const [statement, setStatement] = useState(!!daily.draft?.statement)
  const [note, setNote] = useState(daily.draft?.note ?? '')
  const record = daily.holdRecord?.value ?? null
  const needsStatement = !!record?.release.checks.some((check) => check.key === 'STATEMENT')
  const held = releaseHoldHeld(record, daily.can, statement, needsStatement, daily.busy)
  const go = held || !record ? null : () => actions?.onReleaseHold?.({ holdId, version: record.hold.version, note: note.trim() || null, notMakerStatement: statement })
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('releaseHold.title')}
      size="md"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={say(t, held)} onClick={() => go?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {daily.busy ? <Spinner size={12} /> : <Unlock size={13} aria-hidden />} {t('releaseHold.go')}
          </Button>
        </Footer>
      }
    >
      <form className="fw-pr-dialog" onSubmit={(event) => (event.preventDefault(), go?.())} onKeyDown={submitKeys(go)}>
        <Problem daily={daily} />
        {!record ? (
          daily.holdRecord?.problem ? (
            <EmptyState title={t('part.failed', { part: t('releaseHold.title') })} description={t(daily.holdRecord.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.('holdRecord')}>{t('common.retry')}</Button>} />
          ) : (
            <p className="fw-pr-hint" role="status">
              <Spinner size={12} /> {t('part.loading', { part: t('releaseHold.title') })}
            </p>
          )
        ) : (
          <>
            <p>{t('releaseHold.body')}</p>
            <ul className="fw-pr-checks" aria-label={t('releaseHold.checks')}>
              {record.release.checks.map((check) => (
                <li key={check.key} className="fw-pr-check">
                  {check.ok || (check.key === 'STATEMENT' && statement) ? <CheckCircle2 size={16} className="fw-pr-ico is-ok" aria-hidden /> : <XCircle size={16} className="fw-pr-ico is-blocked" aria-hidden />}
                  <span className="fw-pr-check-body">{say(t, releaseCheckPhrase(check.key, check.ok || (check.key === 'STATEMENT' && statement)))}</span>
                </li>
              ))}
            </ul>
            {needsStatement && <Checkbox checked={statement} onChange={(event) => setStatement(event.target.checked)} label={t('releaseHold.statement')} />}
            <Field label={t('releaseHold.note')} hint={t('releaseHold.noteHint')}>
              <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} />
            </Field>
            <p className="fw-pr-hint">{t('releaseHold.stepUp')}</p>
          </>
        )}
      </form>
    </Modal>
  )
}

// ---- Report finished to stock -----------------------------------------------------------------------------------------------------

function FinishDialog({ workOrder, daily, actions }: { workOrder: WorkOrder; daily: DailyModel; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const finished = daily.finished?.value ?? null
  const [asked, setAsked] = useState<Record<string, number>>(daily.draft?.asked ?? {})
  // gh-s4 (glitch hunt WO-6): the site's one finished-goods place, or none picked when it has several (the person chooses).
  const [placeId, setPlaceId] = useState<string>(daily.draft?.placeId ?? finished?.defaultLocationId ?? (finished?.places.length === 1 ? finished.places[0]!.id : ''))
  const [note, setNote] = useState(daily.draft?.note ?? '')
  const rows = useMemo(() => (finished ? finishRows(finished, asked) : []), [finished, asked])
  const total = rows.reduce((sum, row) => sum + (row.over ? 0 : row.asked), 0)
  const held = finished ? reportHeld(rows, placeId || null, daily.busy) : { key: 'held.loading' }
  const go = held ? null : () => actions?.onReport?.({ cells: reportCells(rows), toLocationId: placeId || null, note: note.trim() || null })
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('finish.title', { number: workOrder.number })}
      size="lg"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={say(t, held)} onClick={() => go?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {daily.busy ? <Spinner size={12} /> : <PackageCheck size={13} aria-hidden />} {t('finish.go', { count: total })}
          </Button>
        </Footer>
      }
    >
      <form className="fw-pr-dialog" onSubmit={(event) => (event.preventDefault(), go?.())} onKeyDown={submitKeys(go)}>
        <Problem daily={daily} />
        <p>{t('finish.body')}</p>
        {finished && (
          <>
            <SummaryTable
              label={t('finish.cells')}
              stackOnPhone
              columns={[t('finish.col.cell'), t('finish.col.released'), t('finish.col.inStock'), t('finish.col.can'), t('finish.col.now')]}
              align={[undefined, 'right', 'right', 'right', 'right']}
              rows={rows.map((row) => ({
                id: row.cellId,
                cells: [
                  <span key="c" className="fw-pr-cell">
                    <span>
                      {row.colourwayCode} {sized(row.size)}
                    </span>
                    <span className="fw-pr-cell-sub">{row.sku ?? t('finish.noSku')}</span>
                  </span>,
                  String(row.netReleased),
                  String(row.inStock),
                  String(row.canReport),
                  <Input
                    key="q"
                    size="sm"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={row.canReport}
                    value={String(row.asked)}
                    disabled={row.canReport === 0}
                    aria-label={t('finish.quantityLabel', { cell: `${row.colourwayCode} ${sized(row.size)}` })}
                    aria-invalid={row.over || undefined}
                    onChange={(event) => setAsked((current) => ({ ...current, [row.cellId]: event.target.value === '' ? 0 : Number(event.target.value) }))}
                  />,
                ],
              }))}
            />
            <Field label={t('finish.place')} hint={t('finish.placeHint', { site: finished.siteCode })}>
              <Select size="sm" value={placeId} onChange={(event) => setPlaceId(event.target.value)} aria-label={t('finish.place')}>
                {finished.places.length === 0 && <option value="">{t('finish.noPlace')}</option>}
                {finished.places.length > 1 && !finished.defaultLocationId && <option value="">{t('finish.pickPlace')}</option>}
                {finished.places.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.code} · {place.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('finish.note')}>
              <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} />
            </Field>
            <p className="fw-pr-hint">{t(finished.tracking === 'SERIAL' ? 'finished.hintSerial' : 'finished.hint')}</p>
          </>
        )}
      </form>
    </Modal>
  )
}

// ---- owr-s4-ns-s9 (no-stops S9): Take back a report to finished goods ------------------------------------------------------------

/**
 * Take back… (a report's row on Finished to stock; production.finish): what goes back per size, why (3–500 characters, kept with the
 * report and in its audit), "Take back N garments". The garments still in finished goods leave the place they went to; Report
 * finished can send them again. A refusal (they left that place, or someone took it back first) is said inside the window.
 */
function TakeBackDialog({ reportId, daily, actions }: { reportId: string; daily: DailyModel; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const locale = useLocale()
  const report = daily.finished?.value?.reports.find((entry) => entry.id === reportId) ?? null
  const [reason, setReason] = useState(daily.draft?.takeBackReason ?? '')
  const lines = report ? takeBackLines(report) : []
  const held = report ? takeBackGoHeld(reason, daily.busy) : { key: 'finished.takeBack.gone' }
  const go = held || !report ? null : () => actions?.onTakeBack?.({ reportId, reason: reason.trim() })
  // gh-s4 (glitch hunt WO-5b; lead 43: never a dead stop): a CANCELLED work order has no door back, so its take back is the override
  // kit — a warning, the reason the window asks anyway, the history row the API writes, and a button that says "anyway".
  const cancelled = daily.finished?.value?.status === 'CANCELLED'
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      // owr-s4-ns-s9b (wave 1 look): its own tile — a take back deletes nothing: the report stays, marked "Taken back". The button's
      // own icon, in slate. (Since owr-s4-ns-take the title alone draws no red bin either: window-icons reads "take … out / off / down".)
      icon={Undo2}
      title={report ? t('finished.takeBack.title', { date: day(report.at, locale) }) : t('finished.takeBack.open')}
      size="md"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={say(t, held)} onClick={() => go?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {daily.busy ? <Spinner size={12} /> : <Undo2 size={13} aria-hidden />} {t(cancelled ? 'finished.takeBack.goAnyway' : 'finished.takeBack.go', { count: report?.open ?? 0 })}
          </Button>
        </Footer>
      }
    >
      <form className="fw-pr-dialog" onSubmit={(event) => (event.preventDefault(), go?.())} onKeyDown={submitKeys(go)}>
        <Problem daily={daily} />
        {!report ? (
          <p>{t('finished.takeBack.gone')}</p>
        ) : (
          <>
            {cancelled && <Banner tone="warning" title={t('finished.takeBack.cancelled')} />}
            <p>{t('finished.takeBack.body', { count: report.open, place: report.locationCode ?? '—' })}</p>
            {lines.length > 0 && (
              <SummaryTable
                label={t('finish.cells')}
                stackOnPhone
                columns={[t('finish.col.cell'), t('finished.col.pieces')]}
                align={[undefined, 'right']}
                rows={lines.map((line) => ({ id: line.label, cells: [line.label, String(line.quantity)] }))}
              />
            )}
            <Field label={t('finished.takeBack.reason')} hint={t('finished.takeBack.reasonHint')}>
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={TAKE_BACK_REASON_MAX} />
            </Field>
          </>
        )}
      </form>
    </Modal>
  )
}

// ---- Reserve leather: the Find hides dialog ------------------------------------------------------------------------------------

function ReserveDialog({ workOrder, itemId, itemColourId, daily, actions }: { workOrder: WorkOrder; itemId: string; itemColourId: string | null; daily: DailyModel; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const locale = useLocale()
  const [selected, setSelected] = useState<readonly string[]>(daily.draft?.picked ?? [])
  const material = workOrder.spec.materials.find((entry) => entry.itemId === itemId && (entry.itemColourId ?? null) === itemColourId) ?? null
  const availability = daily.availability?.value ?? null
  const hides = availability?.hides ?? null
  const free = (hides ?? []).filter((hide) => hideHeld(hide, workOrder.id) === null)
  const pickedArea = (hides ?? []).filter((hide) => selected.includes(hide.hide.id)).reduce((sum, hide) => sum + Number(hide.onHand), 0)
  const held = daily.busy ? t('held.busy') : selected.length === 0 ? t('reserve.held.none') : null
  const columns = useMemo<ColDef<AvailableHide>[]>(
    () => [
      { colId: 'hide', headerName: t('reserve.col.hide'), minWidth: 140, flex: 1, valueGetter: (params) => params.data?.hide.code ?? '' },
      { colId: 'area', headerName: t('reserve.col.area'), minWidth: 110, flex: 0.7, type: 'rightAligned', valueGetter: (params) => (params.data ? `${quantityText(params.data.onHand, locale)} ${availability?.item.baseUom ?? ''}` : '') },
      {
        colId: 'state',
        headerName: t('reserve.col.state'),
        minWidth: 180,
        flex: 1.2,
        cellRenderer: ({ data }: ICellRendererParams<AvailableHide>) => {
          if (!data) return null
          const why = hideHeld(data, workOrder.id)
          return why ? <Tag tone={why === 'reserve.why.mine' ? 'success' : 'warning'}>{t(why)}</Tag> : <Tag tone="info">{t('reserve.free')}</Tag>
        },
      },
    ],
    [t, locale, availability?.item.baseUom, workOrder.id],
  )
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('reserve.title', { material: material ? [material.itemCode, material.colourCode].filter(Boolean).join(' · ') : '—' })}
      size="lg"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onReserve?.([...selected])}>
            {daily.busy ? <Spinner size={12} /> : null} {t('reserve.go', { count: selected.length })}
          </Button>
        </Footer>
      }
    >
      <div className="fw-pr-dialog">
        <Problem daily={daily} />
        <p>{t('reserve.body', { needed: material ? `${quantityText(material.balance, locale)} ${unitShort(material.baseUom, locale)}` : '—' })}</p>
        <ListFrame<AvailableHide>
          label={t('reserve.tableLabel')}
          rows={daily.availability?.problem ? [] : hides}
          rowId={(row) => row.hide.id}
          columns={columns}
          count={hides ? t('reserve.count', { count: hides.length, free: free.length }) : '—'}
          selection={{
            selected,
            onChange: setSelected,
            actions: <SelectionLabel>{t('reserve.picked', { count: selected.length, area: quantityText(String(pickedArea), locale), uom: unitShort(availability?.item.baseUom, locale) })}</SelectionLabel>,
          }}
          isRowSelectable={(row) => {
            const why = hideHeld(row, workOrder.id)
            return why ? t(why) : null
          }}
          listKey={null}
          state={
            daily.availability?.problem ? (
              <EmptyState title={t('part.failed', { part: t('reserve.tableLabel') })} description={t(daily.availability.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.('availability')}>{t('common.retry')}</Button>} />
            ) : hides && hides.length === 0 ? (
              <EmptyState title={t('reserve.empty.title')} description={t('reserve.empty.body')} />
            ) : undefined
          }
        />
        <p className="fw-pr-hint">{t('reserve.hint')}</p>
      </div>
    </Modal>
  )
}

// ---- Split bundle -----------------------------------------------------------------------------------------------------------------

function SplitDialog({ bundleId, bundles, daily, actions }: { bundleId: string; bundles: WorkOrderBundles | null; daily: DailyModel; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const bundle = bundles?.bundles.find((entry) => entry.id === bundleId) ?? null
  const [quantity, setQuantity] = useState(String(daily.draft?.quantity ?? 1))
  const [reason, setReason] = useState<SplitReason | ''>(daily.draft?.splitReason ?? '')
  const [note, setNote] = useState(daily.draft?.note ?? '')
  const held = bundle ? splitAskHeld(Number(quantity), bundle, reason, daily.busy) : { key: 'held.loading' }
  const go = held || !bundle || !reason ? null : () => actions?.onSplit?.({ bundleId, quantity: Number(quantity), reason, note: note.trim() || null })
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('split.title', { code: bundle?.code ?? '—' })}
      size="md"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={say(t, held)} onClick={() => go?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {daily.busy ? <Spinner size={12} /> : <Scissors size={13} aria-hidden />} {t('split.go')}
          </Button>
        </Footer>
      }
    >
      <form className="fw-pr-dialog" onSubmit={(event) => (event.preventDefault(), go?.())} onKeyDown={submitKeys(go)}>
        <Problem daily={daily} />
        {bundle && <p>{t('split.body', { code: bundle.code, quantity: bundle.quantity, cell: `${bundle.colourwayCode} ${sized(bundle.size)}` })}</p>}
        <Field label={t('split.quantity')} hint={bundle ? t('split.quantityHint', { max: bundle.quantity - 1 }) : undefined}>
          <Input size="sm" type="number" inputMode="numeric" min={1} max={bundle ? bundle.quantity - 1 : 1} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
        </Field>
        <fieldset className="fw-wodaily-choices">
          <legend className="fw-pr-h3">{t('split.reason')}</legend>
          {SPLIT_REASONS.map((value) => (
            <RadioCard key={value} variant="row" name="fw-wd-split-reason" value={value} checked={reason === value} selected={reason === value} onChange={() => setReason(value)} title={t(`split.reasons.${value}`)} description={t(`split.reasons.${value}Hint`)} />
          ))}
        </fieldset>
        <Field label={t('split.note')}>
          <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={200} />
        </Field>
        <p className="fw-pr-hint">{t('split.ticket')}</p>
      </form>
    </Modal>
  )
}

// ---- Print: the pick list, the cutting list ------------------------------------------------------------------------------------

function PrintDialog({ what, workOrder, pick, bundles, actions }: { what: 'pick' | 'cutting'; workOrder: WorkOrder; pick: PickList | null; bundles: WorkOrderBundles | null; actions?: DailyActions }) {
  const t = useT(DAILY_NAMESPACE)
  const locale = useLocale()
  const picks = pickRows(pick)
  const cuts = cuttingRows(workOrder, bundles)
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t(`print.${what}.title`, { number: workOrder.number })}
      size="lg"
      footer={
        <Footer onCancel={() => actions?.onDialog?.(null)}>
          <Button size="sm" variant="primary" heldReason={what === 'pick' && !pick ? t('held.loading') : null} onClick={() => window.print()}>
            <Printer size={13} aria-hidden /> {t('print.go')}
          </Button>
        </Footer>
      }
    >
      <div className="fw-wodaily-print">
        <h2 className="fw-pr-h2">
          {t(`print.${what}.heading`)} · {workOrder.number}
          {workOrder.batchNumber ? ` · ${workOrder.batchNumber}` : ''}
        </h2>
        <p className="fw-pr-hint">
          {workOrder.style.code} {workOrder.style.name} · {workOrder.site.code}
        </p>
        {what === 'pick' ? (
          picks.length === 0 ? (
            <p className="fw-pr-hint">{t('print.pick.none')}</p>
          ) : (
            <SummaryTable
              label={t('print.pick.heading')}
              columns={[t('print.col.material'), t('print.col.toIssue'), t('print.col.from')]}
              align={[undefined, 'right', undefined]}
              rows={picks.map((row, index) => ({ id: String(index), cells: [row.material, `${quantityText(row.toIssue, locale)} ${unitShort(row.uom, locale)}`, row.from] }))}
            />
          )
        ) : (
          <SummaryTable
            label={t('print.cutting.heading')}
            columns={[t('print.col.cell'), t('print.col.garments'), t('print.col.parts')]}
            align={[undefined, 'right', undefined]}
            rows={cuts.map((row, index) => ({ id: String(index), cells: [row.cell, String(row.quantity), row.parts] }))}
          />
        )}
        <p className="fw-pr-hint">{t(`print.${what}.foot`)}</p>
      </div>
    </Modal>
  )
}
