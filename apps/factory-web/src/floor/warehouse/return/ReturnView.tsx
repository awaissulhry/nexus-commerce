'use client'

import { Check, CircleAlert, CloudOff, CloudUpload, Info, Lock, Megaphone, Minus, PackageOpen, Plus, RotateCcw, TriangleAlert } from 'lucide-react'
import { FloorButton, type CameraScanner } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { floorDate, floorNumber } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import type { DockReturn } from '../../tasks/returns-in/api'
import { dotted, Shelf, TodoRow, WAREHOUSE_NS } from '../view/parts'
import { PhoneScan } from '../view/PhoneScan'
import type { Here, ReturnList } from './api'
import { countOf, piecesOf, saidOf, waitedFor, type Counts, type ReturnRow } from './model'
import { type NoticeHeld } from '../../model'

/** What customers send back: the list with its scan, one return with its pieces and one button, and what comes after it. View only. */

export interface ReturnViewModel {
  readonly frame: FrameModel
  readonly state: 'loading' | 'ready' | 'closed' | 'offline' | 'unavailable' | 'notFound' | 'noRight'
  /** The returns that still come; null: one return is open. */
  readonly list: ReturnList | null
  /** What was scanned or typed; the list holds only what it names. */
  readonly code: string | null
  readonly dock: DockReturn | null
  readonly counts: Counts
  readonly boxes: number
  readonly damaged: boolean
  readonly online: boolean
  /** Nobody answered the press yet: the numbers are held, and it goes again by itself. */
  readonly waits: boolean
  readonly busy: 'here' | 'undo' | null
  readonly problem: string | null
  readonly done: Here | null
  readonly undoOpen: boolean
  readonly told: 'sending' | 'told' | 'saved' | 'failed' | null
  readonly scanHeld?: NoticeHeld
}

/** "#4" reads "#4" also inside words that run from right to left. */
const inOrder = (number: string, locale: string): string => (locale === 'ur' ? `\u2066${number}\u2069` : number)

export type ReturnAction =
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'open'; readonly id: string }
  | { readonly type: 'count'; readonly lineId: string; readonly count: number }
  | { readonly type: 'boxes'; readonly by: 1 | -1 }
  | { readonly type: 'all' | 'damaged' | 'here' | 'undo' | 'tell' | 'home' | 'retry' }

export function ReturnView({ model, camera, onAction, onFrame }: { readonly model: ReturnViewModel; readonly camera?: CameraScanner; readonly onAction: (action: ReturnAction) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const locale = model.frame.locale ?? 'en'
  const { dock, done } = model
  const rows = dock ? waitedFor(dock) : []
  const pieces = piecesOf(rows, model.counts)
  const held = model.waits ? t('goesItself') : !model.online ? t('returns.needsNetwork') : pieces === 0 ? t('returns.nothing') : model.busy ? t('busy') : null
  const foot = done ? (
    <div className="fw-wh-foot">
      {model.undoOpen ? (
        <div className="fw-wh-undo" role="status">
          <span className="fw-wh-undo-words">
            <Check aria-hidden="true" />
            <span>
              <strong>{t('returns.isHere', { number: inOrder(done.number, locale) })}</strong>
              {!model.online ? <small>{t('undo.needsNetwork')}</small> : null}
            </span>
          </span>
          <FloorButton size="md" variant="secondary" icon={<RotateCcw />} heldReason={!model.online ? t('undo.needsNetwork') : model.busy ? t('busy') : null} onClick={() => onAction({ type: 'undo' })}>
            {fw('undo.label')}
          </FloorButton>
        </div>
      ) : null}
      <FloorButton size="lg" variant="primary" block icon={<Check />} onClick={() => onAction({ type: 'home' })}>
        {fw('delivery.next')}
      </FloorButton>
    </div>
  ) : model.state === 'ready' && dock ? (
    <div className="fw-wh-foot">
      {!model.waits && (!model.online || pieces === 0) ? <p className="fw-wh-sub">{held}</p> : null}
      <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held} onClick={() => onAction({ type: 'here' })}>
        {fw(model.busy === 'here' ? 'busy' : 'returns.here')}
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
        {done ? <DonePart done={done} locale={locale} /> : null}
        {!done && model.state === 'loading' ? <FloorState tone="info" icon={<PackageOpen />} title={t('loading')} busy /> : null}
        {!done && model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={t('returns.offline')} /> : null}
        {!done && model.state === 'notFound' ? <FloorState tone="warning" icon={<CircleAlert />} title={t('returns.notFound')} /> : null}
        {!done && model.state === 'closed' ? <FloorState tone="success" icon={<Check />} title={t('returns.allHere')} /> : null}
        {!done && model.state === 'noRight' ? <FloorState tone="warning" icon={<Lock />} title={t('delivery.noRight')} /> : null}
        {!done && model.state === 'unavailable' ? (
          <FloorState tone="warning" icon={<CircleAlert />} title={t('unavailable')} alert>
            <FloorButton size="lg" variant="primary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {fw('again')}
            </FloorButton>
          </FloorState>
        ) : null}
        {!done && model.state === 'ready' && model.list ? <ListPart model={model} list={model.list} camera={camera} locale={locale} onAction={onAction} /> : null}
        {!done && model.state === 'ready' && dock ? (
          <>
            <section className="fw-wh-head">
              <div className="fw-wh-head-line">
                <h2>{t('returns.one', { number: inOrder(dock.customerNumber ?? dock.number, locale) })}</h2>
                <PackageOpen aria-hidden="true" />
              </div>
              <p className="fw-wh-sub">
                {dock.customerRef ? <bdi>{dock.customerRef}</bdi> : null}
                {dock.customerRef && dock.goodsDueBy ? ' · ' : ''}
                {dock.goodsDueBy ? t('delivery.due', { day: floorDate(`${dock.goodsDueBy}T12:00:00.000Z`, { locale }) }) : ''}
              </p>
            </section>
            <ul className="fw-wh-lines" aria-label={t('returns.lines')} inert={model.waits || model.busy === 'here'}>
              {rows.map((row) => (
                <PieceRow key={row.id} row={row} said={saidOf(row, rows, locale)} counts={model.counts} locale={locale} onAction={onAction} />
              ))}
            </ul>
            <section className="fw-wh-head" inert={model.waits || model.busy === 'here'}>
              <span className="fw-wh-count" role="group" aria-label={t('returns.boxesLabel')}>
                <FloorButton size="md" variant="secondary" icon={<Minus />} aria-label={t('one.less')} heldReason={model.boxes <= 1 ? t('one.least') : null} onClick={() => onAction({ type: 'boxes', by: -1 })} />
                <output aria-live="polite">{t('returns.boxes', { count: model.boxes })}</output>
                <FloorButton size="md" variant="secondary" icon={<Plus />} aria-label={t('one.more')} onClick={() => onAction({ type: 'boxes', by: 1 })} />
              </span>
              <FloorButton size="lg" variant="secondary" block className={model.damaged ? 'fw-wh-bad' : undefined} aria-pressed={model.damaged} icon={model.damaged ? <Check /> : <TriangleAlert />} onClick={() => onAction({ type: 'damaged' })}>
                {fw('returns.damaged')}
              </FloorButton>
            </section>
            <p className="fw-wh-note">
              <Info aria-hidden="true" />
              {t('returns.note')}
            </p>
          </>
        ) : null}
      </div>
    </FloorFrameView>
  )
}

/** What still comes back: scan the paper, type what stands on the box, or tap it. Several with one number: what is inside tells them apart. */
function ListPart({ model, list, camera, locale, onAction }: { readonly model: ReturnViewModel; readonly list: ReturnList; readonly camera?: CameraScanner; readonly locale: string; readonly onAction: (action: ReturnAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const none = model.code !== null && list.returns.length === 0
  return (
    <>
      <PhoneScan camera={camera} resting={Boolean(model.scanHeld)} hint={t('returns.scan')} label={t('give.camera')} onCode={(code) => onAction({ type: 'code', code })} />
      {none ? (
        <section role="alert" className="fw-wh-ask">
          <strong>{t('returns.none', { code: `\u2068${model.code}\u2069` })}</strong>
          <span className="fw-wh-sub">{t('returns.noneWhat')}</span>
          {model.told ? (
            <p className="fw-wh-told" role="status">
              {model.told === 'told' ? <Check aria-hidden="true" /> : model.told === 'saved' ? <CloudUpload aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
              {t(model.told === 'told' ? 'tell.told' : model.told === 'saved' ? 'tell.saved' : model.told === 'sending' ? 'busy' : 'delivery.notTold')}
            </p>
          ) : null}
          {model.told === null || model.told === 'failed' ? (
            <FloorButton size="lg" variant="primary" block icon={<Megaphone />} onClick={() => onAction({ type: 'tell' })}>
              {fw('tell.press')}
            </FloorButton>
          ) : null}
        </section>
      ) : null}
      {model.code !== null && list.returns.length > 1 ? <p className="fw-wh-note"><Info aria-hidden="true" />{t('returns.several')}</p> : null}
      {list.returns.length > 0 ? (
        <ul className="fw-bkc-list" aria-label={t('returns.title')}>
          {list.returns.map((row) => (
            <li key={row.id}>
              <TodoRow
                icon={<PackageOpen />}
                tone="blue"
                rtl={locale === 'ur'}
                title={`${t('returns.one', { number: inOrder(row.number, locale) })} · ${t('pieces', { count: row.pieces })}`}
                sub={dotted([row.first, row.things > 1 ? `+${row.things - 1}` : null, row.customerRef], locale)}
                warn={row.late && row.due ? t('returns.late', { day: floorDate(`${row.due}T12:00:00.000Z`, { locale }) }) : null}
                onOpen={() => onAction({ type: 'open', id: row.id })}
              />
            </li>
          ))}
        </ul>
      ) : model.code === null ? (
        <FloorState tone="success" icon={<Check />} title={t('returns.empty')} />
      ) : null}
      {model.code !== null ? (
        <FloorButton size="md" variant="secondary" block onClick={() => onAction({ type: 'all' })}>
          {fw('returns.all')}
        </FloorButton>
      ) : null}
      {list.more > 0 ? <p className="fw-floor-muted">{t('returns.more', { count: list.more })}</p> : null}
    </>
  )
}

function PieceRow({ row, said, counts, locale, onAction }: { readonly row: ReturnRow; readonly said: string | null; readonly counts: Counts; readonly locale: string; readonly onAction: (action: ReturnAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const now = countOf(row, counts)
  const less = row.expected - now
  return (
    <li className="fw-wh-line fw-wh-came" data-short={less > 0 ? 'true' : undefined}>
      <span className="fw-wh-icon" aria-hidden="true">
        <PackageOpen />
      </span>
      <span className="fw-wh-words">
        <strong>
          <bdi>{row.name}</bdi>
        </strong>
        <span className="fw-wh-sub">{[row.size ? t('returns.size', { size: `\u2068${row.size}\u2069` }) : null, less > 0 ? t('returns.lessPieces', { count: less }) : said ? null : t('returns.asAsked')].filter(Boolean).join(' · ')}</span>
        {said ? (
          <span className="fw-wh-sub">
            <bdi>{said}</bdi>
          </span>
        ) : null}
      </span>
      <span className="fw-wh-count" role="group" aria-label={row.name}>
        <FloorButton size="md" variant="secondary" icon={<Minus />} aria-label={t('one.less')} heldReason={now <= 0 ? t('one.least') : null} onClick={() => onAction({ type: 'count', lineId: row.id, count: now - 1 })} />
        <output aria-live="polite">{floorNumber(now, locale)}</output>
        <FloorButton size="md" variant="secondary" icon={<Plus />} aria-label={t('one.more')} heldReason={less <= 0 ? t('returns.most') : null} onClick={() => onAction({ type: 'count', lineId: row.id, count: now + 1 })} />
      </span>
    </li>
  )
}

function DonePart({ done, locale }: { readonly done: Here; readonly locale: string }) {
  const t = useT(WAREHOUSE_NS)
  return (
    <>
      <section className="fw-wh-done">
        <span className="fw-wh-tick" data-on="true" aria-hidden="true">
          <Check />
        </span>
        <span className="fw-wh-words">
          <strong>{t('returns.piecesHere', { count: done.pieces })}</strong>
          <span className="fw-wh-sub">{t('returns.one', { number: inOrder(done.number, locale) })}</span>
        </span>
      </section>
      <p className="fw-wh-note">
        <Info aria-hidden="true" />
        {t('returns.told')}
      </p>
      {done.missing > 0 ? (
        <p className="fw-wh-trouble">
          <CircleAlert aria-hidden="true" />
          {t('returns.missing', { count: done.missing })}
        </p>
      ) : null}
      {done.place ? (
        <section className="fw-wh-head">
          <strong>{t('delivery.putThem')}</strong>
          <Shelf code={done.place.code} />
        </section>
      ) : null}
    </>
  )
}
