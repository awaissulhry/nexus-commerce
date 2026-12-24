'use client'

import type { ReactNode } from 'react'
import { Check, CircleAlert, CircleSlash, ClipboardList, Layers, Package, PackageCheck, PackageMinus, Scissors, ScanLine, Undo2, X } from 'lucide-react'
import { FloorActionBar, FloorList, FloorListRow, QuantityPad, ScanInput, qtyHeldReason, type CameraScanner, type FloorAction, type FloorActions } from '@nexus/ui/floor'
import { formatDate, formatNumber, formatTime } from '../../../../lib/i18n/format'
import type { Translate } from '../../../../lib/i18n/messages'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../../frame/view/FloorFrameView'
import { FloorState } from '../../../frame/view/FloorState'
import type { TaskProblem } from '../../shared/task-api'
import { HeldLine, ListFooter, ProblemState, TaskCard, TaskLine, Ticks, UndoStrip } from '../../shared/view/TaskParts'
import { coveredCount, hideChoices, hideProgress, ISSUE_REFUSAL_WORDS, lineName, num, otherShadeHides, SCREEN_REFUSALS, shadeOfLine, undoStock, type PadBounds, type PickLine, type PickList, type PickWorkOrderRow } from '../model'
import { returnRows } from '../returns'
import { returnStep, type PickReturnModel, type ReturnAction } from './ReturnStep'
// B-W2b-310: the pick list by bin and kit staging (SCR-384, SCR-385).
import { useDsWords } from '../../../../lib/i18n/ds-parts'
import { kitStep, type KitAction, type KitStepModel } from '../kit/view/KitStep'
import { KIT_REFUSALS } from '../kit/model'
import { WALK_REFUSALS, type PickedLast } from '../picklist/model'
import { BinWalk, PickedLine, type BinWalkModel } from '../picklist/view/BinWalk'
import '../issue.css'
import { type NoticeHeld } from '../../../model'

/**
 * SCR-093 — Pick & issue on the floor (design floor.pick; SCM-215, SCM-194; A2 SCR-093): for which work order (scan its
 * traveller, or pick one of the site's released work orders), what it needs (per material and colour: the need big,
 * what is issued, a tick when covered; stock that may not be issued, with why), and the scan that IS the action — a hide
 * is issued whole by its scan, a lot or a material asks its quantity on the pad, defaulted to what is still needed (never
 * more than is on hand or still needed: an over-issue is the office's). Undo the last issue in one tap. Issuing needs the
 * network (it is not one of the queue's actions): offline the scan is held and says so, and the last pick list read
 * stays on screen as this tablet's copy, with its time. No money anywhere.
 *
 * W2a (B-W2a-75, SCM-216): Return unused, the list's secondary action — what the work order holds goes back to stock (a
 * cut hide as a remnant with its area and a new tag): ./ReturnStep.tsx.
 *
 * W2b (B-W2b-100; SCM-214, SCM-206): Choose hides — a leather line says its hides beside the area against the need ("4 hides
 * · 96.2 of 110 ft²") and the shade lot the work order is cut from; the hides to take next follow, the order's own shade lot
 * first, each with the running area if it is taken. The scan is still the action; a hide of another shade lot is refused
 * in words (the office may let it through). A remnant's own tag (RM-…) is scanned like its hide's.
 *
 * W2b (B-W2b-310; SCM-212, SCM-213): the pick list by bin — the work order's stops in the order of the site's bins, the scan of
 * what is taken at a stop issues it from that place (online first, else kept on the tablet: a stop's issue may queue), an approved
 * substitute's stop issues the substitute — and Kit staging (the kit's place by its label's scan, the lines with their ticks,
 * "Kit complete"): ../picklist, ../kit.
 */

export interface PickPad {
  readonly code: string
  readonly lineKey: string
  readonly value: number | null
  readonly bounds: PadBounds
  readonly uom: string
  /** B-W2b-310: the stop of the pick list by bin it takes from (its key), else none. */
  readonly stop?: string | null
}

export type PickLast =
  | { readonly kind: 'issued'; readonly code: string; readonly quantity: number; readonly uom: string; readonly workOrder: string }
  | { readonly kind: 'undone'; readonly code: string; readonly quantity: number; readonly uom: string }
  // B-W2b-310: a stop of the pick list by bin taken, with its two ticks.
  | PickedLast

export interface PickViewModel {
  frame: FrameModel
  online: boolean
  /** The worker notice holds scans. */
  held?: NoticeHeld
  stage: 'choose' | 'list' | 'return' | /* B-W2b-310 */ 'kit' | 'noPermission'
  /** choose: the site's work orders to pick for; null while they are read. */
  workOrders?: readonly PickWorkOrderRow[] | null
  /** What is on screen is this tablet's copy (no network): when it was read. */
  asOf?: string | null
  /** choose, offline: the tablet has no copy of the list. */
  notOnTablet?: boolean
  list?: PickList | null
  pad?: PickPad | null
  last?: PickLast | null
  /** The code being issued (or undone: `undo`). */
  busy?: string | null
  /** A refusal or a failure, full screen. */
  problem?: { readonly problem: TaskProblem; readonly code: string | null } | null
  /** The site's time zone. */
  timeZone?: string
  /** B-W2a-75: the Return unused step. */
  ret?: PickReturnModel | null
  /** B-W2b-310: the pick list by bin of the work order (null: not read). */
  walk?: BinWalkModel | null
  /** B-W2b-310: Kit staging. */
  kit?: KitStepModel | null
}

export type PickAction =
  | { type: 'scan'; code: string }
  | { type: 'open'; workOrderId: string }
  | { type: 'material'; lineKey: string }
  | { type: 'pad'; value: number | null }
  | { type: 'issue' }
  | { type: 'cancelPad' }
  | { type: 'undo' }
  | { type: 'done' }
  | { type: 'dismiss' }
  | { type: 'retry' }
  | { type: 'returnOpen' }
  | ReturnAction
  // B-W2b-310
  | { type: 'kitOpen' }
  | KitAction

export interface PickViewProps {
  model: PickViewModel
  onAction?: (action: PickAction) => void
  onFrame?: (action: FrameAction) => void
  camera?: CameraScanner
}

const KNOWN = new Set<string>([...ISSUE_REFUSAL_WORDS, ...SCREEN_REFUSALS, /* B-W2b-310 */ ...WALK_REFUSALS, ...KIT_REFUSALS])

/** A unit's short name (`unit.FT2` → "ft²"), else its code. */
export function unitWord(t: Translate, uom: string): string {
  const key = `unit.${uom}`
  const word = t(key)
  return word === key ? uom : word
}

/** The words of a refusal the screen knows (`refusal.<CODE>`), else null: the API's own. */
export function refusalWords(t: Translate, code: string): { message: string; fix: string | null } | null {
  return KNOWN.has(code) ? { message: t(`refusal.${code}.message`), fix: t(`refusal.${code}.fix`) } : null
}

export function PickView({ model, onAction, onFrame, camera }: PickViewProps) {
  const t = useT('floor-issue')
  const shared = useT('floor-tasks')
  const floor = useT('floor')
  const locale = useLocale()
  const ds = useDsWords()
  const send = (action: PickAction) => onAction?.(action)
  const place = { locale, timeZone: model.timeZone }
  const amount = (value: number, uom: string) => `${formatNumber(value, locale, { maximumFractionDigits: 2 })} ${unitWord(t, uom)}`
  const statusOf = (status: string) => {
    const key = `status.workOrder.${status}`
    const word = floor(key)
    return word === key ? status : word
  }
  const camProps = camera ? { scanner: camera, startLabel: floor('scan.camera.start'), stopLabel: floor('scan.camera.stop'), errorLabel: floor('scan.camera.error') } : undefined

  let actions: FloorActions | null = null
  let body: ReactNode

  if (model.stage === 'noPermission') {
    body = <FloorState tone="warning" icon={<CircleSlash />} title={t('noPermission.title')} text={t('noPermission.body')} alert />
  } else if (model.problem) {
    const { problem, code } = model.problem
    body = <ProblemState problem={problem} code={code} words={(refusal) => refusalWords(t, refusal)} />
    const scanAnother: FloorAction = { label: shared('action.scanAnother'), icon: <ScanLine />, onPress: () => send({ type: 'dismiss' }) }
    actions = problem.kind === 'unavailable' || problem.kind === 'offline' ? [scanAnother, { label: shared('action.retry'), icon: <Undo2 />, onPress: () => send({ type: 'retry' }) }] : [scanAnother]
  } else if (model.stage === 'kit' && model.kit) {
    // B-W2b-310: Kit staging.
    ;({ body, actions } = kitStep({ model: model.kit, online: model.online, held: model.held ?? null, t, shared, floor, locale, ds, time: (value) => formatTime(value, place), send, camera }))
  } else if (model.stage === 'return' && model.ret) {
    ;({ body, actions } = returnStep({ ret: model.ret, online: model.online, locale, t, shared, floor, send, words: (code) => refusalWords(t, code), camera }))
  } else if (model.stage === 'choose') {
    body = (
      <div className="fw-floor-stack">
        {!model.online ? <HeldLine text={t('offline.choose')} /> : null}
        <ScanInput
          label={t('choose.scan.label')}
          hint={model.held ? floor(model.held) : t('choose.scan.hint')}
          scannedLabel={(code) => floor('scan.read', { code })}
          keyboardLabel={floor('scan.type')}
          disabled={Boolean(model.held)}
          camera={camProps}
          onScan={(code) => send({ type: 'scan', code })}
        />
        {model.asOf ? <p className="fw-floor-muted">{shared('asOf', { time: formatTime(model.asOf, place) })}</p> : null}
        {model.notOnTablet ? (
          <FloorState tone="warning" icon={<CircleAlert />} title={shared('notOnTablet.title')} text={shared('notOnTablet.body')} />
        ) : model.workOrders === null || model.workOrders === undefined ? (
          <FloorState tone="info" icon={<ClipboardList />} title={t('choose.loading')} busy />
        ) : model.workOrders.length === 0 ? (
          <FloorState tone="info" icon={<ClipboardList />} title={t('choose.empty.title')} text={t('choose.empty.body')} />
        ) : (
          <section className="fw-floor-stack" aria-labelledby="fw-pick-choose">
            <h2 id="fw-pick-choose" className="fw-floor-subtitle">
              {t('choose.list')}
            </h2>
            <FloorList label={t('choose.list')}>
              {model.workOrders.map((row) => (
                <FloorListRow
                  key={row.id}
                  icon={<ClipboardList />}
                  tone={row.status === 'IN_PROGRESS' ? 'info' : 'neutral'}
                  title={<span className="fw-floor-code">{row.number}</span>}
                  meta={[`${row.style.code} · ${row.style.name}`, row.colourways.join(', '), row.dueDate ? t('choose.due', { date: formatDate(`${row.dueDate}T12:00:00Z`, place) }) : null].filter(Boolean).join(' · ')}
                  status={statusOf(row.status)}
                  count={formatNumber(row.pieces, locale)}
                  countLabel={t('choose.pieces', { count: row.pieces })}
                  onPress={() => send({ type: 'open', workOrderId: row.id })}
                />
              ))}
            </FloorList>
            <ListFooter
              count={t('choose.count', { count: model.workOrders.length })}
              keys={[
                { key: 'Tab', does: shared('keys.tab') },
                { key: 'Enter', does: shared('keys.enter') },
                { key: 'Esc', does: shared('keys.escape') },
              ]}
            />
          </section>
        )}
      </div>
    )
  } else {
    const list = model.list
    if (!list) {
      body = <FloorState tone="info" icon={<ClipboardList />} title={t('list.loading')} busy />
    } else {
      const { covered, total } = coveredCount(list)
      const undo = undoStock(list)
      const pad = model.pad
      const padLine = pad ? list.lines.find((line) => line.key === pad.lineKey) ?? null : null
      // B-W2b-310: a stop's pad may take another material (an approved substitute), not a line of the list.
      const padShown = Boolean(pad && (padLine || pad.stop))
      const issuing = Boolean(model.busy)
      // B-W2b-310: with the pick list by bin on this tablet, a stop's scan is kept offline (it may queue).
      const walk = model.walk ?? null
      const scanHeld = (!model.online && !walk) || !list.workOrder.issuable || Boolean(model.held)
      const offlineHeld = model.online ? null : t('offline.short')
      if (pad && padShown) {
        const words = { emptyLabel: t('pad.empty'), rangeLabel: (min: number | undefined, max: number | undefined) => t('pad.range', { min: formatNumber(min ?? 0, locale), max: formatNumber(max ?? 0, locale) }) }
        const held = pad.bounds.covered ? t('pad.covered') : ((pad.stop ? null : offlineHeld) ?? (issuing ? t('busy', { code: pad.code }) : qtyHeldReason(pad.value, pad.bounds, words)))
        actions = [
          { label: t('action.cancel'), icon: <X />, onPress: () => send({ type: 'cancelPad' }) },
          {
            label: pad.value !== null && !pad.bounds.covered ? t('action.issue', { quantity: amount(pad.value, pad.uom) }) : t('action.issueNothing'),
            icon: <PackageCheck />,
            heldReason: held,
            onPress: () => send({ type: 'issue' }),
          },
        ]
      } else {
        const returnable = returnRows(list).length
        actions = [
          { label: t('return.open'), icon: <PackageMinus />, onPress: () => send({ type: 'returnOpen' }), heldReason: offlineHeld ?? (returnable === 0 ? t('return.nothing') : null) },
          // B-W2b-310: Kit staging (its place and the "kit complete" check).
          { label: t('kit.open'), icon: <PackageCheck />, onPress: () => send({ type: 'kitOpen' }), heldReason: walk ? null : t('kit.noWalk') },
          { label: t('action.done'), icon: <Check />, onPress: () => send({ type: 'done' }) },
        ]
      }
      body = (
        <div className="fw-floor-stack">
          {!model.online ? <HeldLine text={walk ? t('walk.offline') : t('offline.held')} /> : null}
          {model.asOf ? <p className="fw-floor-muted">{shared('asOf', { time: formatTime(model.asOf, place) })}</p> : null}
          <TaskCard
            icon={<ClipboardList />}
            type={t('list.workOrder')}
            code={list.workOrder.number}
            status={statusOf(list.workOrder.status)}
            statusTone={list.workOrder.issuable ? (list.workOrder.status === 'IN_PROGRESS' ? 'info' : 'success') : 'danger'}
            big={{ value: `${covered}/${total}`, label: t('list.coveredLabel') }}
            facts={[
              { label: t('list.fact.style'), value: `${list.workOrder.style.code} · ${list.workOrder.style.name}` },
              { label: t('list.fact.batch'), value: list.workOrder.batchNumber ?? '—' },
              { label: t('list.fact.due'), value: list.workOrder.dueDate ? formatDate(`${list.workOrder.dueDate}T12:00:00Z`, place) : '—' },
            ]}
            flags={!list.workOrder.issuable ? <TaskLine tone="danger" icon={<CircleAlert />}>{/* owr-s1-s7-1 (no-stops S7): a cancelled one still gives back what it holds */ list.workOrder.status === 'CANCELLED' ? t('list.cancelledReturn') : t('list.notOpen', { status: statusOf(list.workOrder.status) })}</TaskLine> : null}
          />
          {model.last?.kind === 'issued' ? (
            <div className="fw-pick-result" role="status">
              <TaskLine tone="success" icon={<PackageCheck />}>
                {t('last.issued', { code: model.last.code, quantity: amount(model.last.quantity, model.last.uom), workOrder: model.last.workOrder })}
              </TaskLine>
              <Ticks state="recorded" />
            </div>
          ) : model.last?.kind === 'picked' ? (
            <PickedLine last={model.last} t={t} amount={(value, uom) => amount(num(value), uom)} />
          ) : model.last?.kind === 'undone' ? (
            <TaskLine tone="info" icon={<Undo2 />}>
              {t('last.undone', { code: model.last.code, quantity: amount(model.last.quantity, model.last.uom) })}
            </TaskLine>
          ) : null}
          {undo && !pad ? (
            <UndoStrip
              text={t('undo.text', { code: undo.code, quantity: amount(undo.quantity, undo.line?.baseUom ?? '') })}
              ticks="recorded"
              onUndo={() => send({ type: 'undo' })}
              undoHeld={offlineHeld ?? (model.busy === 'undo' ? t('busyUndo') : null)}
            />
          ) : null}
          {pad && padShown ? (
            <section className="fw-pick-pad" aria-labelledby="fw-pick-pad-title">
              <h2 id="fw-pick-pad-title" className="fw-floor-section-title">
                <span className="fw-floor-inline-icon" aria-hidden="true">
                  <Package />
                </span>
                {t('pad.title', { code: pad.code })}
              </h2>
              {padLine ? <p className="fw-floor-muted">{lineName(padLine)}</p> : null}
              {pad.bounds.covered ? (
                <TaskLine tone="warning" icon={<CircleAlert />}>
                  {t('pad.covered')}
                </TaskLine>
              ) : (
                <QuantityPad
                  label={t('pad.label')}
                  value={pad.value}
                  onChange={(value) => send({ type: 'pad', value })}
                  unit={unitWord(t, pad.uom)}
                  min={pad.bounds.min}
                  max={pad.bounds.max}
                  decimals={pad.bounds.decimals}
                  expected={pad.bounds.suggested}
                  expectedLabel={(expected) => t('pad.expected', { quantity: formatNumber(expected, locale, { maximumFractionDigits: 2 }) })}
                  quickValues={[{ value: pad.bounds.suggested, label: t('pad.all') }]}
                  decimalSeparator={locale === 'it' ? ',' : '.'}
                  separatorLabel={t('pad.separator')}
                  decrementLabel={t('pad.minus')}
                  incrementLabel={t('pad.plus')}
                  clearLabel={t('pad.clear')}
                  backLabel={t('pad.back')}
                  emptyLabel={t('pad.empty')}
                  rangeLabel={(min, max) => t('pad.range', { min: formatNumber(min ?? 0, locale), max: formatNumber(max ?? 0, locale) })}
                  message={pad.stop ? t('walk.padHere', { quantity: amount(pad.bounds.max, pad.uom) }) : padLine && num(padLine.toIssue) > pad.bounds.max ? t('pad.onHandOnly', { quantity: amount(pad.bounds.max, pad.uom) }) : undefined}
                  messageTone="info"
                  autoFocus
                />
              )}
            </section>
          ) : (
            <ScanInput
              label={t('list.scan.label')}
              hint={model.held ? floor(model.held) : !model.online ? (walk ? t('walk.offlineScan') : t('offline.short')) : !list.workOrder.issuable ? t('list.notOpenShort') : issuing ? t('busy', { code: model.busy ?? '' }) : t('list.scan.hint')}
              scannedLabel={(code) => floor('scan.read', { code })}
              keyboardLabel={floor('scan.type')}
              disabled={scanHeld || issuing}
              camera={camProps}
              onScan={(code) => send({ type: 'scan', code })}
            />
          )}
          {walk && !pad ? <BinWalk model={walk} t={t} shared={shared} amount={(value, uom) => amount(num(value), uom)} /> : null}
          {!pad ? <ChooseHides list={list} t={t} amount={amount} figure={(value) => formatNumber(value, locale, { maximumFractionDigits: 2 })} /> : null}
          <section className="fw-floor-stack" aria-labelledby="fw-pick-need">
            <h2 id="fw-pick-need" className="fw-floor-subtitle">
              {t('list.title')}
            </h2>
            {list.lines.length === 0 ? (
              <FloorState tone="info" icon={<ClipboardList />} title={t('list.empty.title')} text={t('list.empty.body')} />
            ) : (
              <>
                <FloorList label={t('list.title')}>
                  {list.lines.map((line) => (
                    <LineRow key={line.key} line={line} t={t} amount={amount} figure={(value) => formatNumber(value, locale, { maximumFractionDigits: 2 })} selected={pad?.lineKey === line.key} onMaterial={!scanHeld && !issuing && !pad && line.tracking === 'NONE' && !line.covered && num(line.usable.onHand) > 0 ? () => send({ type: 'material', lineKey: line.key }) : undefined} />
                  ))}
                </FloorList>
                <ListFooter
                  count={t('list.count', { covered, total })}
                  keys={[
                    { key: 'Enter', does: pad ? t('keys.issue') : t('keys.done') },
                    { key: '0–9', does: t('keys.digits') },
                    { key: 'Esc', does: shared('keys.escape') },
                  ]}
                />
              </>
            )}
          </section>
          <HeldStock list={list} t={t} amount={amount} />
        </div>
      )
    }
  }

  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={actions ? <FloorActionBar label={t('title')} actions={actions} /> : undefined}>
      {body}
    </FloorFrameView>
  )
}

/** B-W2b-100: "4 hides · 96.2 of 110 ft²" — a leather line's hides beside its area against the need. */
export function hidesWords(t: Translate, figure: (value: number) => string, unit: string, progress: { count: number; issued: number; planned: number }): string {
  return t('hides.progress', { count: progress.count, area: figure(progress.issued), need: figure(progress.planned), unit })
}

/** B-W2b-100: the shade lot a line's work order is cut from, in words; mixed when two or more. */
function shadeWords(t: Translate, line: PickLine): string | null {
  const shade = shadeOfLine(line)
  if (!shade) return null
  const one = (lot: { lotCode: string; shadeLabel: string | null }) => (lot.shadeLabel ? t('shade.lotShade', { lot: lot.lotCode, shade: lot.shadeLabel }) : t('shade.lot', { lot: lot.lotCode }))
  return shade.mixed ? t('shade.mixed', { lots: shade.lots.map(one).join('; ') }) : t('shade.cutFrom', { lot: one(shade.lots[0]!) })
}

function LineRow({ line, t, amount, figure, selected, onMaterial }: { line: PickLine; t: Translate; amount: (value: number, uom: string) => string; figure: (value: number) => string; selected: boolean; onMaterial?: () => void }) {
  const next = line.usable.candidates[0]
  const toIssue = num(line.toIssue)
  const usable = num(line.usable.onHand)
  const progress = hideProgress(line)
  const meta = [
    progress ? hidesWords(t, figure, unitWord(t, line.baseUom), progress) : t('line.issued', { issued: amount(num(line.issued), line.baseUom), planned: amount(num(line.planned), line.baseUom) }),
    progress ? shadeWords(t, line) : null,
    // B-W2b-100: a leather line's next hide is the order's own shade lot first, not always the oldest.
    !line.covered && next ? t(progress ? 'hides.next' : 'line.next', { code: next.remnant?.code ?? next.hideCode ?? next.lotCode ?? line.itemCode, location: next.locationCode }) : null,
    !line.covered && line.tracking === 'NONE' && usable > 0 ? t('line.tapMaterial') : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <FloorListRow
      icon={line.covered ? <Check /> : line.tracking === 'HIDE' ? <Scissors /> : <Package />}
      tone={line.covered ? 'success' : usable <= 0 ? 'warning' : 'neutral'}
      title={lineName(line)}
      meta={meta}
      status={line.covered ? t('line.covered') : usable <= 0 ? t('line.noStock') : t('line.toIssue', { quantity: amount(toIssue, line.baseUom) })}
      count={figure(num(line.planned))}
      countLabel={t('line.need', { unit: unitWord(t, line.baseUom) })}
      selected={selected}
      onPress={onMaterial}
    />
  )
}

/**
 * B-W2b-100 (SCM-214): Choose hides — per leather line not covered, the hides to take next with the running area if each is
 * taken ("→ 5 hides · 148.6 of 410 ft²"), the work order's own shade lot first; a hide of another shade lot says so (its
 * scan is refused under one shade lot per order). Read-only: the scan issues.
 */
function ChooseHides({ list, t, amount, figure }: { list: PickList; t: Translate; amount: (value: number, uom: string) => string; figure: (value: number) => string }) {
  const oneShade = (list.shadeRule ?? 'ORDER') === 'ORDER'
  const lines = list.lines.map((line) => ({ line, choices: hideChoices(line, oneShade) })).filter((entry) => entry.choices.length > 0)
  if (lines.length === 0) return null
  return (
    <section className="fw-floor-stack" aria-labelledby="fw-pick-hides">
      <h2 id="fw-pick-hides" className="fw-floor-subtitle">
        {t('hides.title')}
      </h2>
      {lines.map(({ line, choices }) => {
        const unit = unitWord(t, line.baseUom)
        const progress = hideProgress(line)!
        const shade = shadeWords(t, line)
        return (
          <div key={line.key} className="fw-floor-stack">
            <p className="fw-floor-muted">
              {lineName(line)} · {hidesWords(t, figure, unit, progress)}
              {shade ? ` · ${shade}` : ''}
            </p>
            <FloorList label={t('hides.listLabel', { line: lineName(line) })}>
              {choices.map((choice) => (
                <FloorListRow
                  key={choice.code}
                  icon={choice.remnantCode ? <Layers /> : <Scissors />}
                  tone={choice.covers ? 'success' : 'neutral'}
                  title={<span className="fw-floor-code">{choice.code}</span>}
                  meta={[
                    choice.remnantCode ? t('hides.remnant') : null,
                    choice.lotCode ? (choice.shadeLabel ? t('shade.lotShade', { lot: choice.lotCode, shade: choice.shadeLabel }) : t('shade.lot', { lot: choice.lotCode })) : null,
                    choice.grade ? t('hides.grade', { grade: choice.grade }) : null,
                    choice.locationCode,
                    choice.sameShade === true ? t('hides.sameShade') : choice.sameShade === false ? t('hides.otherShade') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  status={t('hides.running', { count: choice.runningCount, area: figure(choice.runningArea), need: figure(progress.planned), unit })}
                  count={amount(choice.area, line.baseUom)}
                  countLabel={t('hides.area')}
                />
              ))}
            </FloorList>
            {otherShadeHides(line, oneShade) > 0 ? <p className="fw-floor-muted">{t('hides.otherShadeCount', { count: otherShadeHides(line, oneShade) })}</p> : null}
          </div>
        )
      })}
    </section>
  )
}

function HeldStock({ list, t, amount }: { list: PickList; t: Translate; amount: (value: number, uom: string) => string }) {
  const rows = list.lines.flatMap((line) => line.held.map((held) => ({ line, held })))
  if (rows.length === 0) return null
  return (
    <section className="fw-floor-stack" aria-labelledby="fw-pick-held">
      <h2 id="fw-pick-held" className="fw-floor-subtitle">
        {t('held.title')}
      </h2>
      {rows.map(({ line, held }) => {
        const reasonKey = `held.reason.${held.reason}`
        const reason = t(reasonKey) === reasonKey ? held.reason : t(reasonKey)
        return (
          <TaskLine key={`${line.key}-${held.lotCode}`} tone="warning" icon={<CircleSlash />}>
            {t('held.row', { lot: held.lotCode, item: lineName(line), reason, quantity: amount(num(held.onHand), line.baseUom) })}
            {held.hides > 0 ? ` · ${t('held.hides', { count: held.hides })}` : ''}
          </TaskLine>
        )
      })}
    </section>
  )
}
