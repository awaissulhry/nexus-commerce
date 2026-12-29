'use client'

import { useState } from 'react'
import { Camera, Check, CircleAlert, CloudOff, CloudUpload, Info, Layers, Lock, Megaphone, Minus, Plus, RotateCcw, TriangleAlert, Truck, Warehouse } from 'lucide-react'
import { FloorButton, QuantityPad } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloorWindowLabels } from '../../basket/parts'
import { floorDate, floorNumber } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import { amount, dotted, own, Shelf, unitAlone, WAREHOUSE_NS } from '../view/parts'
import type { DeliveryLine, DeliveryPage, TakenIn } from './api'
import { asksArea, cameState, decimalsOf, mayBeBad, NOT_GOOD_FAULTS, openCount, readyCounts, unitOf, type Came, type NotGoodFault } from './model'

/**
 * A delivery at the door: who it is from, one row for each thing with the number the order speaks of, − and + for what is different, and one
 * button. After it: what is in, what lies on hold, what is missing, and Undo. View only.
 */

export interface DeliveryViewModel {
  readonly frame: FrameModel
  readonly state: 'loading' | 'ready' | 'closed' | 'offline' | 'unavailable' | 'notFound' | 'noRight'
  readonly page: DeliveryPage | null
  readonly came: Came
  readonly online: boolean
  /** Nobody answered the press yet: the numbers are held, and it goes again by itself. */
  readonly waits?: boolean
  readonly busy: 'take' | 'undo' | null
  readonly problem: string | null
  readonly done: TakenIn | null
  readonly undoOpen: boolean
  /** Did the office hear what is missing or bad? null: there was nothing to tell. */
  readonly told: 'sending' | 'told' | 'saved' | 'failed' | null
  readonly photos: number
  readonly photosLeft: number
  /** Taken before the page was loaded anew: a device keeps no photo. */
  readonly photosGone?: boolean
  /** The thing whose number is typed. */
  readonly pad: string | null
  /** The thing whose bad part is typed. */
  readonly badPad?: string | null
  /** The leather whose area on the paper is typed now. */
  readonly area?: string | null
  /** The office refused more than was ordered: what is over. */
  readonly over?: readonly { readonly line: DeliveryLine; readonly over: number }[] | null
  /** "Something is bad" is open: for a thing, or which thing (null). */
  readonly bad: { readonly lineId: string | null } | null
}

export type DeliveryAction =
  | { readonly type: 'step'; readonly lineId: string; readonly by: 1 | -1 }
  | { readonly type: 'pad'; readonly lineId: string }
  | { readonly type: 'count'; readonly lineId: string; readonly count: number }
  | { readonly type: 'badPad'; readonly lineId: string }
  | { readonly type: 'badCount'; readonly lineId: string; readonly count: number }
  | { readonly type: 'areaPad'; readonly lineId: string }
  | { readonly type: 'area'; readonly lineId: string; readonly area: number }
  | { readonly type: 'onlyOrdered' }
  | { readonly type: 'bad'; readonly lineId?: string }
  | { readonly type: 'badClose' }
  | { readonly type: 'fault'; readonly lineId: string; readonly fault: NotGoodFault }
  | { readonly type: 'badStep'; readonly lineId: string; readonly by: 1 | -1 }
  | { readonly type: 'photo' | 'photosAgain' | 'take' | 'undo' | 'putAway' | 'home' | 'retry' | 'forOffice' }

const nameOf = (line: DeliveryLine): string => [line.name, line.colour].filter(Boolean).join(' · ')

export function DeliveryView({ model, onAction, onFrame }: { readonly model: DeliveryViewModel; readonly onAction: (action: DeliveryAction) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const locale = model.frame.locale ?? 'en'
  const { page, done } = model
  const state = page ? cameState(page, model.came) : null
  const line = model.pad ? (page?.lines.find((entry) => entry.id === model.pad) ?? null) : null
  const badLine = model.badPad ? (page?.lines.find((entry) => entry.id === model.badPad) ?? null) : null
  const areaLine = model.area ? (page?.lines.find((entry) => entry.id === model.area) ?? null) : null
  const tu = useT('floor-issue')
  // What is wrong with a customer's own goods is the office's talk with the customer: tell it, nothing is claimed of a supplier.
  const maybe = page && !page.customer ? page.lines.filter(mayBeBad) : []
  const from = page?.customer ? t('customer.who') : (page?.order.supplier ?? '')
  const foot = done ? (
    <div className="fw-wh-foot">
      {model.undoOpen ? (
        <div className="fw-wh-undo" role="status">
          <span className="fw-wh-undo-words">
            <Check aria-hidden="true" />
            <span>
              <strong>{page?.customer ? t('customer.isIn') : t('delivery.isIn', { supplier: from })}</strong>
              {!model.online ? <small>{t('undo.needsNetwork')}</small> : null}
            </span>
          </span>
          <FloorButton size="md" variant="secondary" icon={<RotateCcw />} heldReason={!model.online ? t('undo.needsNetwork') : model.busy ? t('busy') : null} onClick={() => onAction({ type: 'undo' })}>
            {fw('undo.label')}
          </FloorButton>
        </div>
      ) : null}
      {done.atDoor > 0 ? (
        <FloorButton size="lg" variant="primary" block icon={<Warehouse />} onClick={() => onAction({ type: 'putAway' })}>
          {fw('delivery.putAway')}
        </FloorButton>
      ) : (
        <FloorButton size="lg" variant="primary" block icon={<Check />} onClick={() => onAction({ type: 'home' })}>
          {fw('delivery.next')}
        </FloorButton>
      )}
    </div>
  ) : model.state === 'ready' && page && state && page.lines.length > 0 ? (
    <div className="fw-wh-foot">
      {!model.waits && (state.kind === 'held' || !model.online) ? <p className="fw-wh-sub">{t(!model.online ? 'delivery.needsNetwork' : `delivery.held.${state.kind === 'held' ? state.why : 'nothing'}`)}</p> : null}
      <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={model.waits ? t('goesItself') : !model.online ? t('delivery.needsNetwork') : state.kind === 'held' ? t(`delivery.held.${state.why}`) : model.busy ? t('busy') : null} onClick={() => onAction({ type: 'take' })}>
        {fw(model.busy === 'take' ? 'busy' : state.kind === 'different' ? 'delivery.this' : 'delivery.all')}
      </FloorButton>
    </div>
  ) : undefined
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={foot}>
      <div className="fw-bk-stack fw-home fw-wh">
        {!done && model.waits ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {t('goesItself')}
          </p>
        ) : null}
        {model.problem ? (
          <p role="alert" className="fw-floor-notice" data-tone="danger">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            {model.problem}
          </p>
        ) : null}
        {!done && model.over && model.over.length > 0 ? (
          <section role="alert" className="fw-wh-ask">
            <strong>{t('delivery.over.title')}</strong>
            {model.over.map(({ line: entry, over }) => (
              <span key={entry.id}>{t('delivery.over.line', { thing: own(nameOf(entry), locale), quantity: amount(tu, over, asksArea(entry) ? entry.uom : unitOf(entry), locale) })}</span>
            ))}
            <span className="fw-wh-sub">{t('delivery.over.what')}</span>
            <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={!model.online ? t('delivery.needsNetwork') : model.busy ? t('busy') : null} onClick={() => onAction({ type: 'onlyOrdered' })}>
              {fw('delivery.over.take')}
            </FloorButton>
          </section>
        ) : null}
        {done ? <DonePart model={model} done={done} locale={locale} onAction={onAction} /> : null}
        {!done && model.state === 'loading' ? <FloorState tone="info" icon={<Truck />} title={t('loading')} busy /> : null}
        {!done && model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={t('delivery.offline')} /> : null}
        {!done && model.state === 'notFound' ? <FloorState tone="warning" icon={<CircleAlert />} title={t('delivery.notFound')} /> : null}
        {!done && model.state === 'closed' ? <FloorState tone="success" icon={<Check />} title={t('delivery.closed')} /> : null}
        {!done && model.state === 'noRight' ? <FloorState tone="warning" icon={<Lock />} title={t('delivery.noRight')} /> : null}
        {!done && model.state === 'unavailable' ? (
          <FloorState tone="warning" icon={<CircleAlert />} title={t('unavailable')} alert>
            <FloorButton size="lg" variant="primary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {fw('again')}
            </FloorButton>
          </FloorState>
        ) : null}
        {!done && model.state === 'ready' && page ? (
          <>
            <section className="fw-wh-head">
              <div className="fw-wh-head-line">
                <h2>
                  <bdi>{from}</bdi>
                </h2>
                <Truck aria-hidden="true" />
              </div>
              <p className="fw-wh-sub">
                <bdi>{page.order.number}</bdi>
                {page.order.due ? ` · ${t('delivery.due', { day: floorDate(`${page.order.due}T12:00:00.000Z`, { locale }) })}` : ''}
              </p>
            </section>
            {(page.forOffice ?? []).length > 0 ? (
              <section className="fw-wh-ask">
                <strong>{t('customer.office.title')}</strong>
                {page.forOffice!.map((thing) => (
                  <bdi key={thing}>{thing}</bdi>
                ))}
                <span className="fw-wh-sub">{t('customer.office.what')}</span>
                {model.told ? (
                  <p className="fw-wh-told" role="status">
                    {t(model.told === 'told' ? 'tell.told' : model.told === 'saved' ? 'tell.saved' : model.told === 'sending' ? 'busy' : 'delivery.notTold')}
                  </p>
                ) : null}
                {model.told === null || model.told === 'failed' ? (
                  <FloorButton size="lg" variant="primary" block icon={<Megaphone />} onClick={() => onAction({ type: 'forOffice' })}>
                    {fw('customer.office.press')}
                  </FloorButton>
                ) : null}
              </section>
            ) : null}
            {page.lines.length > 0 ? (
              <>
                <ul className="fw-wh-lines" aria-label={t('delivery.lines')} inert={model.waits === true || model.busy === 'take'}>
                  {page.lines.map((entry) => (
                    <CameRow key={entry.id} line={entry} agreed={page.customer === true} came={model.came} locale={locale} onAction={onAction} />
                  ))}
                </ul>
                <div className="fw-wh-two" inert={model.waits === true || model.busy === 'take'}>
                  <FloorButton size="lg" variant="secondary" icon={<Camera />} heldReason={!model.online ? t('delivery.needsNetwork') : null} onClick={() => onAction({ type: 'photo' })}>
                    {model.photos > 0 ? fw('delivery.photos', { count: model.photos }) : fw('delivery.photo')}
                  </FloorButton>
                  {maybe.length > 0 ? (
                    <FloorButton size="lg" variant="secondary" className="fw-wh-bad" icon={<TriangleAlert />} onClick={() => onAction({ type: 'bad', ...(maybe.length === 1 ? { lineId: maybe[0]!.id } : {}) })}>
                      {fw('delivery.bad')}
                    </FloorButton>
                  ) : null}
                </div>
                <p className="fw-wh-note">
                  <Info aria-hidden="true" />
                  {t(page.customer ? 'customer.note' : 'delivery.note')}
                </p>
              </>
            ) : null}
          </>
        ) : null}
      </div>
      {!model.waits && line ? <PadWindow line={line} count={model.came[line.id]?.count ?? null} locale={locale} onAction={onAction} onClose={() => onAction({ type: 'pad', lineId: '' })} /> : null}
      {!model.waits && badLine ? <BadPadWindow line={badLine} came={model.came} locale={locale} onAction={onAction} /> : null}
      {!model.waits && areaLine ? <AreaWindow line={areaLine} area={model.came[areaLine.id]?.area ?? null} locale={locale} onAction={onAction} /> : null}
      {!model.waits && model.bad && page ? <BadWindow lines={maybe} lineId={model.bad.lineId} came={model.came} onAction={onAction} /> : null}
    </FloorFrameView>
  )
}

/** One thing: its name, the number that came with − and +, and what of it is bad. */
function CameRow({ line, agreed, came, locale, onAction }: { readonly line: DeliveryLine; /** A customer's own: agreed, not ordered. */ readonly agreed: boolean; readonly came: Came; readonly locale: string; readonly onAction: (action: DeliveryAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const now = came[line.id] ?? { count: null, bad: null }
  const expected = openCount(line)
  const less = expected !== null && now.count !== null ? expected - now.count : 0
  const unit = unitOf(line)
  const what = amount(tu, now.count ?? 0, unit, locale)
  return (
    <li className="fw-wh-line fw-wh-came" data-short={less > 0 || now.bad ? 'true' : undefined}>
      <span className="fw-wh-icon" aria-hidden="true">
        <Layers />
      </span>
      <span className="fw-wh-words">
        <strong>
          <bdi>{nameOf(line)}</bdi>
        </strong>
        <span className="fw-wh-sub">
          {expected === null ? t('delivery.howMany') : less > 0 ? t('delivery.less', { quantity: amount(tu, less, unit, locale) }) : less < 0 ? t('delivery.more', { quantity: amount(tu, -less, unit, locale) }) : t(agreed ? 'customer.asAgreed' : 'delivery.asOrdered')}
          {line.waits ? ` · ${t('delivery.waits')}` : ''}
          {line.tracking === 'HIDE' ? ` · ${t('delivery.notMeasured')}` : ''}
        </span>
      </span>
      <span className="fw-wh-count" role="group" aria-label={nameOf(line)}>
        <FloorButton size="md" variant="secondary" icon={<Minus />} aria-label={t('one.less')} heldReason={now.count === null || now.count === 0 ? t('one.least') : null} onClick={() => onAction({ type: 'step', lineId: line.id, by: -1 })} />
        <FloorButton size="md" variant="quiet" className="fw-wh-number" aria-label={t('delivery.type', { quantity: what })} onClick={() => onAction({ type: 'pad', lineId: line.id })}>
          <span>{now.count === null ? '?' : floorNumber(now.count, locale, { maximumFractionDigits: decimalsOf(line) })}</span>
          <small>{what.replace(/[\u2068\u2069]/g, '').replace(/^[\d.,\s]+/, '')}</small>
        </FloorButton>
        <FloorButton size="md" variant="secondary" icon={<Plus />} aria-label={t('one.more')} onClick={() => onAction({ type: 'step', lineId: line.id, by: 1 })} />
      </span>
      {asksArea(line) && (now.count ?? 0) > 0 ? (
        <FloorButton size="md" variant="secondary" block className="fw-wh-area" onClick={() => onAction({ type: 'areaPad', lineId: line.id })}>
          {(now.area ?? 0) > 0 ? t('delivery.area.is', { quantity: amount(tu, now.area!, line.uom, locale) }) : t('delivery.area.ask')}
        </FloorButton>
      ) : null}
      {now.bad ? (
        <span className="fw-wh-badline">
          <TriangleAlert aria-hidden="true" />
          <span>{t(`delivery.fault.${now.bad.fault}`)}</span>
          <span className="fw-wh-count" role="group" aria-label={t('delivery.badCount')}>
            <FloorButton size="md" variant="secondary" icon={<Minus />} aria-label={t('one.less')} onClick={() => onAction({ type: 'badStep', lineId: line.id, by: -1 })} />
            <FloorButton size="md" variant="quiet" className="fw-wh-number" aria-label={t('delivery.typeBad', { quantity: amount(tu, now.bad.quantity, unit, locale) })} onClick={() => onAction({ type: 'badPad', lineId: line.id })}>
              <span>{floorNumber(now.bad.quantity, locale, { maximumFractionDigits: decimalsOf(line) })}</span>
            </FloorButton>
            <FloorButton size="md" variant="secondary" icon={<Plus />} aria-label={t('one.more')} heldReason={now.bad.quantity >= (now.count ?? 0) ? t('delivery.badMost') : null} onClick={() => onAction({ type: 'badStep', lineId: line.id, by: 1 })} />
          </span>
        </span>
      ) : null}
    </li>
  )
}

/** A big number, typed. */
function PadWindow({ line, count, locale, onAction, onClose }: { readonly line: DeliveryLine; readonly count: number | null; readonly locale: string; readonly onAction: (action: DeliveryAction) => void; readonly onClose: () => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const [value, setValue] = useState<number | null>(count)
  const decimals = decimalsOf(line)
  const unit = unitAlone(tu, value ?? 0, unitOf(line), locale)
  return (
    <Modal open onClose={onClose} title={nameOf(line)} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <div className="fw-wh-ready">
          {readyCounts(line).map((entry) => (
            <FloorButton key={entry.less} size="md" variant="secondary" onClick={() => onAction({ type: 'count', lineId: line.id, count: entry.count })}>
              {entry.less === 'half' ? t('pad.half') : t('delivery.less', { quantity: floorNumber(entry.less, locale) })}
            </FloorButton>
          ))}
        </div>
        <QuantityPad
          // The unit stands in the label: a phone is too narrow for it beside a number of three digits.
          label={`${t('one.quantity')} (${unit})`}
          value={value}
          onChange={setValue}
          min={0}
          max={999_999}
          decimals={decimals}
          decimalSeparator={locale === 'it' ? ',' : '.'}
          separatorLabel={t('pad.separator')}
          decrementLabel={t('one.less')}
          incrementLabel={t('one.more')}
          clearLabel={t('pad.clear')}
          backLabel={t('pad.back')}
          emptyLabel={t('pad.empty')}
          rangeLabel={() => t('pad.empty')}
        />
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={value === null ? t('pad.empty') : null} onClick={() => onAction({ type: 'count', lineId: line.id, count: value ?? 0 })}>
          {fw('pad.ok')}
        </FloorButton>
      </div>
    </Modal>
  )
}

/** How many are bad, typed; when all of it is, one press. */
function BadPadWindow({ line, came, locale, onAction }: { readonly line: DeliveryLine; readonly came: Came; readonly locale: string; readonly onAction: (action: DeliveryAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const all = came[line.id]?.count ?? 0
  const [value, setValue] = useState<number | null>(came[line.id]?.bad?.quantity ?? null)
  const unit = unitOf(line)
  return (
    <Modal open onClose={() => onAction({ type: 'badPad', lineId: '' })} title={t('delivery.badCount')} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <div className="fw-wh-ready">
          <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'badCount', lineId: line.id, count: all })}>
            {t('delivery.badAll', { quantity: amount(tu, all, unit, locale) })}
          </FloorButton>
        </div>
        <QuantityPad
          label={`${nameOf(line)} (${unitAlone(tu, value ?? 0, unit, locale)})`}
          value={value}
          onChange={setValue}
          min={0}
          max={all}
          decimals={decimalsOf(line)}
          decimalSeparator={locale === 'it' ? ',' : '.'}
          separatorLabel={t('pad.separator')}
          decrementLabel={t('one.less')}
          incrementLabel={t('one.more')}
          clearLabel={t('pad.clear')}
          backLabel={t('pad.back')}
          emptyLabel={t('pad.empty')}
          rangeLabel={() => t('delivery.badMost')}
        />
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={value === null ? t('pad.empty') : value > all ? t('delivery.badMost') : null} onClick={() => onAction({ type: 'badCount', lineId: line.id, count: value ?? 0 })}>
          {fw('pad.ok')}
        </FloorButton>
      </div>
    </Modal>
  )
}

/** The area of all the hides, as the supplier's paper says it. */
function AreaWindow({ line, area, locale, onAction }: { readonly line: DeliveryLine; readonly area: number | null; readonly locale: string; readonly onAction: (action: DeliveryAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const [value, setValue] = useState<number | null>(area)
  return (
    <Modal open onClose={() => onAction({ type: 'areaPad', lineId: '' })} title={t('delivery.area.ask')} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <QuantityPad
          label={`${nameOf(line)} (${unitAlone(tu, value ?? 0, line.uom, locale)})`}
          value={value}
          onChange={setValue}
          min={0}
          max={999_999}
          decimals={2}
          decimalSeparator={locale === 'it' ? ',' : '.'}
          separatorLabel={t('pad.separator')}
          decrementLabel={t('one.less')}
          incrementLabel={t('one.more')}
          clearLabel={t('pad.clear')}
          backLabel={t('pad.back')}
          emptyLabel={t('pad.empty')}
          rangeLabel={() => t('pad.empty')}
        />
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={value === null || value <= 0 ? t('pad.empty') : null} onClick={() => onAction({ type: 'area', lineId: line.id, area: value ?? 0 })}>
          {fw('pad.ok')}
        </FloorButton>
      </div>
    </Modal>
  )
}

/** "Something is bad": which thing (when there are several), then what is wrong with it. One of it is bad; more is − and + on its row. */
function BadWindow({ lines, lineId, came, onAction }: { readonly lines: readonly DeliveryLine[]; readonly lineId: string | null; readonly came: Came; readonly onAction: (action: DeliveryAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const line = lines.find((entry) => entry.id === lineId) ?? null
  return (
    <Modal open onClose={() => onAction({ type: 'badClose' })} title={line ? nameOf(line) : t('delivery.bad')} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line">{t(line ? 'delivery.whatWrong' : 'delivery.whichThing')}</p>
        <div className="fw-wh-picks">
          {line
            ? NOT_GOOD_FAULTS.map((fault) => (
                <FloorButton key={fault} size="lg" variant="secondary" block aria-pressed={came[line.id]?.bad?.fault === fault} onClick={() => onAction({ type: 'fault', lineId: line.id, fault })}>
                  {fw(`delivery.fault.${fault}`)}
                </FloorButton>
              ))
            : lines.map((entry) => (
                <FloorButton key={entry.id} size="lg" variant="secondary" block onClick={() => onAction({ type: 'bad', lineId: entry.id })}>
                  <bdi>{nameOf(entry)}</bdi>
                </FloorButton>
              ))}
        </div>
      </div>
    </Modal>
  )
}

function DonePart({ model, done, locale, onAction }: { readonly model: DeliveryViewModel; readonly done: TakenIn; readonly locale: string; readonly onAction: (action: DeliveryAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  // What is not good stands on the receipt already: the office has it, also when there was nothing else to tell.
  const told = model.told ?? (done.faultsWritten && done.onHold.length > 0 ? 'told' : null)
  const trouble = done.missing.length > 0 || done.onHold.length > 0 || told !== null
  return (
    <>
      <section className="fw-wh-done">
        <span className="fw-wh-tick" data-on="true" aria-hidden="true">
          <Check />
        </span>
        <span className="fw-wh-words">
          <strong>{t('delivery.in', { count: done.things })}</strong>
          <span className="fw-wh-sub">{dotted([done.number, done.labels !== null && done.labels > 0 ? t('delivery.labels', { count: done.labels }) : null], locale)}</span>
        </span>
      </section>
      {trouble ? (
        <section className="fw-wh-head">
          {done.missing.map((part) => (
            <p key={`m-${part.name}`} className="fw-wh-trouble">
              <CircleAlert aria-hidden="true" />
              {t('delivery.missing', { thing: own(part.name, locale), quantity: amount(tu, part.quantity, part.uom, locale) })}
            </p>
          ))}
          {done.onHold.map((part) => (
            <p key={`h-${part.name}`} className="fw-wh-trouble">
              <TriangleAlert aria-hidden="true" />
              {t('delivery.onHold', { thing: own(part.name, locale), quantity: amount(tu, part.quantity, part.uom, locale), place: own(part.place, locale) })}
            </p>
          ))}
          <p className="fw-wh-told" role="status">
            {told === 'told' ? <Check aria-hidden="true" /> : told === 'saved' ? <CloudUpload aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
            {t(told === 'told' ? 'tell.told' : told === 'saved' ? 'tell.saved' : told === 'sending' ? 'busy' : 'delivery.notTold')}
          </p>
        </section>
      ) : null}
      {model.photosGone ? (
        <>
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <Camera />
            </span>
            {t('delivery.photosGone')}
          </p>
          <FloorButton size="md" variant="secondary" block icon={<Camera />} heldReason={!model.online ? t('delivery.needsNetwork') : null} onClick={() => onAction({ type: 'photo' })}>
            {fw('delivery.photo')}
          </FloorButton>
        </>
      ) : null}
      {model.photosLeft > 0 ? (
        <FloorButton size="md" variant="secondary" block icon={<Camera />} onClick={() => onAction({ type: 'photosAgain' })}>
          {fw('delivery.photosLeft', { count: model.photosLeft })}
        </FloorButton>
      ) : null}
      {(done.placed ?? []).length > 0 ? (
        <section className="fw-wh-head">
          <strong>{t('delivery.putThem')}</strong>
          <ul className="fw-wh-put">
            {done.placed!.map((part) => (
              <li key={part.name}>
                <span className="fw-wh-words">
                  <bdi>{part.name}</bdi>
                  <span className="fw-wh-sub">{amount(tu, part.quantity, part.uom, locale)}</span>
                </span>
                <Shelf code={part.place} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {(done.toMark ?? []).length > 0 ? (
        <section className="fw-wh-head">
          <strong>{t('delivery.mark.title')}</strong>
          <ul className="fw-wh-put">
            {done.toMark!.map((part) => (
              <li key={part.code}>
                <span className="fw-wh-words">
                  <bdi>{part.name}</bdi>
                  {part.place ? <bdi className="fw-wh-sub">{part.place}</bdi> : null}
                </span>
                <bdi dir="ltr" className="fw-wh-code">
                  {part.code}
                </bdi>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {done.waiting ? <p className="fw-wh-note"><Info aria-hidden="true" />{t('delivery.waiting', { count: done.waiting.things, place: own(done.waiting.place, locale) })}</p> : null}
      {done.atDoor > 0 ? <p className="fw-wh-note"><Info aria-hidden="true" />{t('delivery.atDoor', { count: done.atDoor })}</p> : null}
    </>
  )
}
