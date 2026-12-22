'use client'

import { useState } from 'react'
import { Check, CircleAlert, CloudOff, CloudUpload, Hand, Info, Layers, Lock, Megaphone, Minus, Plus, RotateCcw, ScanLine } from 'lucide-react'
import { FloorButton, ScanInput, type CameraScanner } from '@nexus/ui/floor'
import { DeptChip } from '../../../lib/department/view/DeptChip'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import type { DepartmentLook } from '../../basket/api'
import { deptOf } from '../../basket/model'
import { useFloorWindowLabels } from '../../basket/parts'
import { floorTime } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import { stopBounds, stopHeld, stopKey, takesWhole, type WalkStop } from '../../tasks/issue/picklist/model'
import type { CameraSaid } from '../../tasks/pack/phone/view/PackCamera'
import type { GiveLine, Together } from '../model'
import { amount, Shelf, WAREHOUSE_NS } from '../view/parts'
import { PhoneScan } from '../view/PhoneScan'

/**
 * Give the material of one work: what it is and where it goes, how far it is, the camera, one row for each thing with its shelf. A scan gives;
 * a tap on a row does the same without a label, and there one can give less. What is short has its own words and two ways. View only.
 */

export interface GiveViewModel {
  readonly frame: FrameModel
  readonly state: 'loading' | 'ready' | 'offline' | 'unavailable' | 'notFound' | 'noRight'
  readonly head: { readonly name: string; readonly product: string | null; readonly pieces: number | null; readonly to: DepartmentLook | null }
  /** The work is closed: nothing goes to it any more. */
  readonly notOpen: boolean
  readonly lines: readonly GiveLine[]
  readonly progress: { readonly done: number; readonly all: number }
  readonly said: CameraSaid | null
  readonly scanHeld: boolean
  readonly open: WalkStop | null
  /** The thing opened is a substitute: all of it goes in one press. */
  readonly together?: Together | null
  /** Of its hides, those in the hand already. */
  readonly gathered?: ReadonlySet<string>
  /** The line whose "Another lot" was pressed. */
  readonly other: string | null
  readonly told: Readonly<Record<string, 'sending' | 'told' | 'saved' | 'failed'>>
  readonly online: boolean
  /** The last one given, while it can be taken back; `waits`: it is still on this phone. */
  /** With no network: when this phone read the list. */
  readonly keptAt?: string | null
  readonly last: { readonly words: string; readonly waits: boolean; readonly unsent?: boolean; readonly busy: boolean } | null
}

export type GiveAction =
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'open'; readonly stop: WalkStop }
  | { readonly type: 'close' }
  | { readonly type: 'gather'; readonly stop: WalkStop }
  | { readonly type: 'together' }
  | { readonly type: 'give'; readonly stop: WalkStop; readonly quantity?: number }
  | { readonly type: 'undo' }
  | { readonly type: 'other'; readonly key: string }
  | { readonly type: 'tell'; readonly line: GiveLine }
  | { readonly type: 'done' }
  | { readonly type: 'retry' }

export function GiveView({ model, onAction, onFrame, camera }: { readonly model: GiveViewModel; readonly onAction: (action: GiveAction) => void; readonly onFrame?: (action: FrameAction) => void; readonly camera?: CameraScanner }) {
  const t = useT(WAREHOUSE_NS)
  const tf = useT('floor')
  const fw = useFloorWords(WAREHOUSE_NS)
  const locale = model.frame.locale ?? 'en'
  const { done, all } = model.progress
  const finished = model.state === 'ready' && all > 0 && done === all
  const left = all - done
  const to = deptOf(model.head.to, locale)
  const phone = Boolean(model.frame.phone)
  const scans = model.state === 'ready' && !model.notOpen && !finished
  const foot =
    model.state === 'ready' && (model.last || finished) ? (
      <div className="fw-wh-foot">
        {model.last ? (
          <div className="fw-wh-undo" role="status">
            <span className="fw-wh-undo-words">
              {model.last.waits ? <CloudUpload aria-hidden="true" /> : <Check aria-hidden="true" />}
              <span>
                <strong>{t(model.last.waits ? 'undo.saved' : 'undo.given')}</strong> <bdi>{model.last.words}</bdi>
                {!model.last.unsent && (model.last.waits || !model.online) ? <small>{t('undo.needsNetwork')}</small> : null}
              </span>
            </span>
            <FloorButton size="md" variant="secondary" icon={<RotateCcw />} heldReason={!model.last.unsent && (model.last.waits || !model.online) ? t('undo.needsNetwork') : model.last.busy ? t('busy') : null} onClick={() => onAction({ type: 'undo' })}>
              {fw('undo.label')}
            </FloorButton>
          </div>
        ) : null}
        {finished ? (
          <FloorButton size="lg" variant="primary" block icon={<Check />} onClick={() => onAction({ type: 'done' })}>
            {fw('give.done')}
          </FloorButton>
        ) : null}
      </div>
    ) : undefined
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={foot}>
      <div className="fw-bk-stack fw-home fw-wh">
        {model.state === 'loading' ? <FloorState tone="info" icon={<Hand />} title={t('loading')} busy /> : null}
        {model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={t('give.offline')} /> : null}
        {model.state === 'notFound' ? <FloorState tone="warning" icon={<CircleAlert />} title={t('give.notFound')} /> : null}
        {model.state === 'noRight' ? <FloorState tone="warning" icon={<Lock />} title={t('give.noRight')} /> : null}
        {model.state === 'unavailable' ? (
          <FloorState tone="warning" icon={<CircleAlert />} title={t('unavailable')} alert>
            <FloorButton size="lg" variant="primary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {fw('again')}
            </FloorButton>
          </FloorState>
        ) : null}
        {model.state === 'ready' ? (
          <>
            <section className="fw-wh-head" aria-label={t('give.row', { name: model.head.name })}>
              <div className="fw-wh-head-line">
                <h1>
                  <bdi>{model.head.name}</bdi>
                </h1>
                <span className="fw-wh-of">{t('give.progress', { done, all })}</span>
              </div>
              {to ? (
                <p className="fw-wh-sub">
                  {t('give.bring')} <DeptChip dept={to} />
                </p>
              ) : null}
              <p className="fw-wh-sub">{[model.head.product, model.head.pieces !== null ? t('pieces', { count: model.head.pieces }) : null].filter(Boolean).join(' · ')}</p>
              {all > 1 && all <= 12 ? (
                <span className="fw-wh-bars" aria-hidden="true">
                  {Array.from({ length: all }, (_, at) => (
                    <i key={at} data-on={at < done ? 'true' : undefined} />
                  ))}
                </span>
              ) : null}
            </section>
            {model.keptAt ? <p className="fw-floor-muted">{t('give.keptAt', { time: floorTime(model.keptAt, { locale }) })}</p> : null}
            {model.notOpen ? <p className="fw-floor-notice" data-tone="warning">{t('give.closed')}</p> : null}
            {scans ? (
              phone ? (
                <PhoneScan camera={camera} resting={model.scanHeld || model.open !== null} hint={t('give.hint')} said={model.said} onCode={(code) => onAction({ type: 'code', code })} label={t('give.camera')} />
              ) : (
                <>
                  <ScanInput label={t('give.hint')} hint={model.scanHeld ? tf('tile.held.notice') : undefined} disabled={model.scanHeld} scannedLabel={(code) => t('type.read', { code })} onScan={(code) => onAction({ type: 'code', code })} />
                  {model.said ? (
                    <p role="status" className="fw-floor-notice" data-tone={model.said.tone === 'bad' ? 'danger' : 'success'}>
                      {[model.said.title, model.said.body].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                </>
              )
            ) : null}
            {all === 0 ? <FloorState tone="info" icon={<Layers />} title={t('give.nothing')} /> : null}
            <ul className="fw-wh-lines" aria-label={t('give.lines')}>
              {model.lines.map((line) => (
                <Line key={line.key} line={line} model={model} locale={locale} onAction={onAction} />
              ))}
            </ul>
            {!finished && left > 0 && !model.notOpen ? <p className="fw-wh-left">{t('give.left', { count: left })}</p> : null}
          </>
        ) : null}
      </div>
      {model.open && model.together ? <GiveTogether all={model.together} gathered={model.gathered ?? new Set()} locale={locale} onAction={onAction} /> : model.open ? <GiveOne stop={model.open} locale={locale} onAction={onAction} /> : null}
    </FloorFrameView>
  )
}

/** One material: how much of it, its shelf, given or not; what is short, with the two ways. */
function Line({ line, model, locale: at, onAction }: { readonly line: GiveLine; readonly model: GiveViewModel; readonly locale: string; readonly onAction: (action: GiveAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tf = useT('floor')
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const next = line.stops[0] ?? null
  const held = line.held
  const face = (
    <>
      <span className="fw-wh-icon" aria-hidden="true">
        <Layers />
      </span>
      <span className="fw-wh-words">
        <strong>
          <bdi>{[line.name, line.colour].filter(Boolean).join(' · ')}</bdi>
        </strong>
        {line.done ? <span className="fw-wh-sub">{[line.insteadOf ? t('give.instead', { thing: line.insteadOf }) : null, t('give.given')].filter(Boolean).join(' · ')}</span> : <span className="fw-wh-sub">{[line.insteadOf ? t('give.instead', { thing: line.insteadOf }) : null, amount(tu, line.quantity, line.uom, at), line.stops.length > 1 ? t('give.parts', { count: line.stops.length }) : null].filter(Boolean).join(' · ')}</span>}
      </span>
      {next && !line.done ? <Shelf code={next.location.code} /> : null}
      <span className="fw-wh-tick" data-on={line.done ? 'true' : undefined} aria-hidden="true">
        {line.done ? <Check /> : null}
      </span>
    </>
  )
  return (
    <li className="fw-wh-line" data-done={line.done ? 'true' : undefined} data-short={!line.done && line.short > 0 ? 'true' : undefined}>
      {next && !line.done && !model.notOpen ? (
        <FloorButton size="lg" variant="quiet" block className="fw-wh-line-press" heldReason={model.scanHeld ? tf('tile.held.notice') : null} onClick={() => onAction({ type: 'open', stop: next })}>
          {face}
        </FloorButton>
      ) : (
        <div className="fw-wh-line-press">{face}</div>
      )}
      {!line.done && line.short > 0 ? (
        <div className="fw-wh-short">
          <p>
            <CircleAlert aria-hidden="true" />
            <span>
              {t('short.line', { quantity: amount(tu, line.short, line.uom, at) })}
              {held ? ` ${t(`held.${held}`)}` : ''}
              {!held && line.waiting > 0 ? ` ${t('short.waiting', { quantity: amount(tu, line.waiting, line.uom, at) })}` : ''}
              {line.awayAt.length > 0 ? ` ${t('short.away', { place: line.awayAt.join(', ') })}` : ''}
            </span>
          </p>
          {model.other === line.key ? <p className="fw-wh-sub">{t('short.scanOther')}</p> : null}
          <div className="fw-wh-two">
            {line.insteadOf ? null : (
              <FloorButton size="md" variant="secondary" icon={<ScanLine />} aria-pressed={model.other === line.key} onClick={() => onAction({ type: 'other', key: line.key })}>
                {fw('short.other')}
              </FloorButton>
            )}
            {model.told[line.key] === 'told' || model.told[line.key] === 'saved' ? (
              <p className="fw-wh-told" role="status">
                {model.told[line.key] === 'told' ? <Check aria-hidden="true" /> : <CloudUpload aria-hidden="true" />}
                {t(model.told[line.key] === 'told' ? 'tell.told' : 'tell.saved')}
              </p>
            ) : (
              <FloorButton size="md" variant="secondary" icon={<Megaphone />} heldReason={model.told[line.key] === 'sending' ? t('busy') : null} onClick={() => onAction({ type: 'tell', line })}>
                {fw(model.told[line.key] === 'failed' ? 'tell.again' : 'tell.press')}
              </FloorButton>
            )}
          </div>
        </div>
      ) : null}
    </li>
  )
}

/** One thing without its label: how much, one press. A hide goes whole, by its own number. */
function GiveOne({ stop, locale, onAction }: { readonly stop: WalkStop; readonly locale: string; readonly onAction: (action: GiveAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const bounds = stopBounds(stop)
  const step = bounds.decimals === 0 ? 1 : 0.5
  const [value, setValue] = useState(bounds.suggested)
  const whole = takesWhole(stop)
  const code = stop.hideCode ?? stop.lotCode
  return (
    <Modal open onClose={() => onAction({ type: 'close' })} title={stop.itemName} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-wh-one">
          <Shelf code={stop.location.code} />
          {code ? <bdi dir="ltr">{code}</bdi> : null}
        </p>
        {whole ? (
          <p className="fw-wh-big">{amount(tu, stop.quantity, stop.baseUom, locale)}</p>
        ) : (
          <div className="fw-wh-stepper" role="group" aria-label={t('one.quantity')}>
            <FloorButton size="lg" variant="secondary" icon={<Minus />} aria-label={t('one.less')} heldReason={value - step <= 0 ? t('one.least') : null} onClick={() => setValue((now) => Math.max(step, Math.round((now - step) * 100) / 100))} />
            <output className="fw-wh-big" aria-live="polite">
              {amount(tu, value, stop.baseUom, locale)}
            </output>
            <FloorButton size="lg" variant="secondary" icon={<Plus />} aria-label={t('one.more')} heldReason={value >= bounds.max ? t('one.most') : null} onClick={() => setValue((now) => Math.min(bounds.max, Math.round((now + step) * 100) / 100))} />
          </div>
        )}
        <FloorButton size="lg" variant="primary" block icon={<Hand />} heldReason={stopHeld(stop) ? t(`held.${stopHeld(stop)}`) : null} onClick={() => onAction({ type: 'give', stop, ...(whole || value === bounds.suggested ? {} : { quantity: value }) })}>
          {fw('one.give')}
        </FloorButton>
      </div>
    </Modal>
  )
}

/** A substitute: another material than the work asked for. All of it goes in one press, its hides ticked first, and it does not come back. */
function GiveTogether({ all, gathered, locale, onAction }: { readonly all: Together; readonly gathered: ReadonlySet<string>; readonly locale: string; readonly onAction: (action: GiveAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const missing = all.hides ? all.stops.filter((stop) => !gathered.has(stopKey(stop))).length : 0
  const held = all.held ? t(`together.held.${all.held}`) : missing > 0 ? t('together.left', { count: missing }) : null
  return (
    <Modal open onClose={() => onAction({ type: 'close' })} title={all.name} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-wh-big">{amount(tu, all.total, all.uom, locale)}</p>
        <ul className="fw-wh-gather" aria-label={t('give.lines')}>
          {all.stops.map((stop) => {
            const code = stop.hideCode ?? stop.lotCode
            const face = (
              <>
                <Shelf code={stop.location.code} />
                <span>
                  {code ? <bdi dir="ltr">{code}</bdi> : null} {amount(tu, stop.quantity, stop.baseUom, locale)}
                </span>
              </>
            )
            return (
              <li key={stopKey(stop)}>
                {all.hides ? (
                  <FloorButton size="md" variant="secondary" block aria-pressed={gathered.has(stopKey(stop))} icon={gathered.has(stopKey(stop)) ? <Check /> : <ScanLine />} onClick={() => onAction({ type: 'gather', stop })}>
                    {face}
                  </FloorButton>
                ) : (
                  <span className="fw-wh-one">{face}</span>
                )}
              </li>
            )
          })}
        </ul>
        <p className="fw-wh-note">
          <Info aria-hidden="true" />
          {held ?? t('one.instead')}
        </p>
        <FloorButton size="lg" variant="primary" block icon={<Hand />} heldReason={held} onClick={() => onAction({ type: 'together' })}>
          {fw('one.give')}
        </FloorButton>
      </div>
    </Modal>
  )
}
