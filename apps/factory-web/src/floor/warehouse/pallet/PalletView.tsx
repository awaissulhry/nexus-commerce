'use client'

import { useState } from 'react'
import { Check, CircleAlert, CloudOff, CloudUpload, FileText, Info, Layers, Lock, RotateCcw, Truck, Warehouse } from 'lucide-react'
import { FloorButton, QuantityPad } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloorWindowLabels } from '../../basket/parts'
import { floorDate, floorNumber } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import { digitsOf } from '../model'
import { amount, dotted, own, Shelf, unitAlone, WAREHOUSE_NS } from '../view/parts'
import type { Pallet, PalletCame, PalletLine } from './api'
import { cameOf, hidesOf, nothingCame, palletRows, type Less, type PalletRow } from './model'

/** A pallet between our plants: from where or to where, its paper, what is on it, and one button. View only. */

export interface PalletViewModel {
  readonly frame: FrameModel
  readonly state: 'loading' | 'ready' | 'closed' | 'offline' | 'unavailable' | 'notFound' | 'noRight'
  readonly page: Pallet | null
  readonly less: Less
  /** The row whose "less came" is open. */
  readonly open: string | null
  readonly online: boolean
  /** Nobody answered the press yet: the numbers are held, and it goes again by itself. */
  readonly waits?: boolean
  readonly busy: 'say' | 'undo' | null
  readonly problem: string | null
  /** `came`: null, it left. */
  readonly done: { readonly came: PalletCame | null; readonly undoUntil: string } | null
  readonly undoOpen: boolean
  /** Did the office hear what is missing? null: there was nothing to tell. */
  readonly told: 'sending' | 'told' | 'saved' | 'failed' | null
}

export type PalletAction =
  | { readonly type: 'open'; readonly row: string | null }
  | { readonly type: 'less'; readonly lineId: string; readonly came: number }
  | { readonly type: 'say' | 'undo' | 'putAway' | 'home' | 'retry' }

export function PalletView({ model, onAction, onFrame }: { readonly model: PalletViewModel; readonly onAction: (action: PalletAction) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const locale = model.frame.locale ?? 'en'
  const { page, done } = model
  const comes = page?.transfer.side === 'COMES'
  const rows = page ? palletRows(page.lines) : []
  const row = rows.find((entry) => entry.key === model.open) ?? null
  const different = Object.keys(model.less).length > 0
  const nothing = page !== null && comes && nothingCame(page.lines, model.less)
  const held = model.waits ? t('goesItself') : !model.online ? t('pallet.needsNetwork') : nothing ? t('pallet.nothing') : model.busy ? t('busy') : null
  const plant = page?.transfer.plant ?? ''
  const lies = (done?.came?.things ?? 0) > (done?.came?.placed.length ?? 0)
  const foot = done ? (
    <div className="fw-wh-foot">
      {model.undoOpen ? (
        <div className="fw-wh-undo" role="status">
          <span className="fw-wh-undo-words">
            <Check aria-hidden="true" />
            <span>
              <strong>{t(comes ? 'pallet.came' : 'pallet.left')}</strong>
              {!model.online ? <small>{t('undo.needsNetwork')}</small> : null}
            </span>
          </span>
          <FloorButton size="md" variant="secondary" icon={<RotateCcw />} heldReason={!model.online ? t('undo.needsNetwork') : model.busy ? t('busy') : null} onClick={() => onAction({ type: 'undo' })}>
            {fw('undo.label')}
          </FloorButton>
        </div>
      ) : null}
      {lies ? (
        <FloorButton size="lg" variant="primary" block icon={<Warehouse />} onClick={() => onAction({ type: 'putAway' })}>
          {fw('delivery.putAway')}
        </FloorButton>
      ) : (
        <FloorButton size="lg" variant="primary" block icon={<Check />} onClick={() => onAction({ type: 'home' })}>
          {fw('delivery.next')}
        </FloorButton>
      )}
    </div>
  ) : model.state === 'ready' && page && rows.length > 0 ? (
    <div className="fw-wh-foot">
      {!model.waits && (!model.online || nothing) ? <p className="fw-wh-sub">{held}</p> : null}
      <FloorButton size="lg" variant="primary" block icon={comes ? <Check /> : <Truck />} heldReason={held} onClick={() => onAction({ type: 'say' })}>
        {fw(model.busy === 'say' ? 'busy' : !comes ? 'pallet.left' : different ? 'delivery.this' : 'pallet.came')}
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
        {done ? <DonePart model={model} plant={plant} locale={locale} /> : null}
        {!done && model.state === 'loading' ? <FloorState tone="info" icon={<Truck />} title={t('loading')} busy /> : null}
        {!done && model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={t('pallet.offline')} /> : null}
        {!done && model.state === 'notFound' ? <FloorState tone="warning" icon={<CircleAlert />} title={t('pallet.notFound')} /> : null}
        {!done && model.state === 'closed' ? <FloorState tone="success" icon={<Check />} title={t(comes ? 'pallet.isHere' : 'pallet.isGone')} /> : null}
        {!done && model.state === 'noRight' ? <FloorState tone="warning" icon={<Lock />} title={t('pallet.noRight')} /> : null}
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
                {/* The plant's name is a piece of its own: in Urdu "from" stands after it, on its left. */}
                <h2>{t(comes ? 'pallet.from' : 'pallet.to', { plant: `\u2068${plant}\u2069` })}</h2>
                <Truck aria-hidden="true" />
              </div>
              <p className="fw-wh-sub">
                <bdi>{page.transfer.number}</bdi>
                {page.transfer.packages !== null ? ` · ${t('pallet.packages', { count: page.transfer.packages })}` : ''}
                {comes && page.transfer.due ? ` · ${t('delivery.due', { day: floorDate(`${page.transfer.due}T12:00:00.000Z`, { locale }) })}` : ''}
              </p>
            </section>
            <ul className="fw-wh-lines" aria-label={t('pallet.lines')} inert={model.waits === true || model.busy === 'say'}>
              {rows.map((entry) => (
                <PalletThing key={entry.key} row={entry} comes={comes} less={model.less} locale={locale} onOpen={() => onAction({ type: 'open', row: entry.key })} />
              ))}
            </ul>
            <p className="fw-wh-note">
              {comes ? <Info aria-hidden="true" /> : <FileText aria-hidden="true" />}
              {comes ? t('pallet.noteCame') : t('pallet.notePaper', { paper: page.transfer.paper ?? '' })}
            </p>
          </>
        ) : null}
      </div>
      {row && comes && !model.waits ? row.hides ? <HidesWindow row={row} less={model.less} onAction={onAction} /> : <LessWindow line={row.lines[0]!} name={row.name} less={model.less} locale={locale} onAction={onAction} /> : null}
    </FloorFrameView>
  )
}

/** One thing on the pallet: what the paper says of it, and "less came" where it comes; its shelf where it goes. */
function PalletThing({ row, comes, less, locale, onOpen }: { readonly row: PalletRow; readonly comes: boolean; readonly less: Less; readonly locale: string; readonly onOpen: () => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const came = cameOf(row, less)
  const short = came < row.quantity
  const count = hidesOf(row, less)
  const code = row.hides ? null : row.lines[0]!.code
  return (
    <li className="fw-wh-line fw-wh-pallet" data-short={short ? 'true' : undefined}>
      <span className="fw-wh-icon" aria-hidden="true">
        <Layers />
      </span>
      <span className="fw-wh-words">
        <strong>
          <bdi>{row.name}</bdi>
        </strong>
        <span className="fw-wh-sub">
          {row.hides ? `${t('pallet.hides', { count })} · ` : ''}
          {amount(tu, came, row.uom, locale)}
          {code ? (
            <>
              {' · '}
              <bdi dir="ltr">{code}</bdi>
            </>
          ) : null}
        </span>
        {short ? <span className="fw-wh-warn">{row.hides ? t('pallet.hidesMissing', { count: row.lines.length - count }) : t('delivery.less', { quantity: amount(tu, row.quantity - came, row.uom, locale) })}</span> : null}
      </span>
      {comes ? (
        <FloorButton size="md" variant="secondary" aria-label={t('pallet.lessOf', { thing: row.name })} onClick={onOpen}>
          {fw(short ? 'pallet.change' : 'pallet.less')}
        </FloorButton>
      ) : (
        <span className="fw-wh-shelves">
          {row.shelves.map((shelf) => (
            <Shelf key={shelf} code={shelf} />
          ))}
        </span>
      )}
    </li>
  )
}

/** Which hide is not on the pallet: a hide comes whole or not at all. */
function HidesWindow({ row, less, onAction }: { readonly row: PalletRow; readonly less: Less; readonly onAction: (action: PalletAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const close = () => onAction({ type: 'open', row: null })
  return (
    <Modal open onClose={close} title={t('pallet.whichHide')} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <div className="fw-wh-picks">
          {row.lines.map((line) => {
            const missing = less[line.id] === 0
            return (
              <FloorButton key={line.id} size="lg" variant="secondary" block aria-pressed={missing} icon={missing ? <CircleAlert /> : <Check />} onClick={() => onAction({ type: 'less', lineId: line.id, came: missing ? Number(line.quantity) : 0 })}>
                <bdi dir="ltr">{line.code}</bdi> {t(missing ? 'pallet.notHere' : 'pallet.here')}
              </FloorButton>
            )
          })}
        </div>
        <FloorButton size="lg" variant="primary" block icon={<Check />} onClick={close}>
          {fw('pad.ok')}
        </FloorButton>
      </div>
    </Modal>
  )
}

/** How much came of one thing: none of it is one press. */
function LessWindow({ line, name, less, locale, onAction }: { readonly line: PalletLine; readonly name: string; readonly less: Less; readonly locale: string; readonly onAction: (action: PalletAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const fw = useFloorWords(WAREHOUSE_NS)
  const labels = useFloorWindowLabels()
  const most = Number(line.quantity)
  const [value, setValue] = useState<number | null>(less[line.id] ?? null)
  const over = value !== null && value > most
  return (
    <Modal open onClose={() => onAction({ type: 'open', row: null })} title={name} size="sm" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        <div className="fw-wh-ready">
          <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'less', lineId: line.id, came: 0 })}>
            {fw('pallet.none')}
          </FloorButton>
          <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'less', lineId: line.id, came: most })}>
            {t('pallet.allOf', { quantity: amount(tu, most, line.uom, locale) })}
          </FloorButton>
        </div>
        <QuantityPad
          label={`${t('pallet.howMuch')} (${unitAlone(tu, value ?? 0, line.uom, locale)})`}
          value={value}
          onChange={setValue}
          min={0}
          max={most}
          decimals={Math.max(digitsOf(line.uom), (line.quantity.split('.')[1] ?? '').replace(/0+$/, '').length)}
          decimalSeparator={locale === 'it' ? ',' : '.'}
          separatorLabel={t('pad.separator')}
          decrementLabel={t('one.less')}
          incrementLabel={t('one.more')}
          clearLabel={t('pad.clear')}
          backLabel={t('pad.back')}
          emptyLabel={t('pad.empty')}
          rangeLabel={() => t('pallet.most', { quantity: floorNumber(most, locale, { maximumFractionDigits: 4 }) })}
        />
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={value === null ? t('pad.empty') : over ? t('pallet.most', { quantity: floorNumber(most, locale, { maximumFractionDigits: 4 }) }) : null} onClick={() => onAction({ type: 'less', lineId: line.id, came: value ?? most })}>
          {fw('pad.ok')}
        </FloorButton>
      </div>
    </Modal>
  )
}

function DonePart({ model, plant, locale }: { readonly model: PalletViewModel; readonly plant: string; readonly locale: string }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const came = model.done?.came ?? null
  const { told } = model
  return (
    <>
      <section className="fw-wh-done">
        <span className="fw-wh-tick" data-on="true" aria-hidden="true">
          <Check />
        </span>
        <span className="fw-wh-words">
          <strong>{came ? t('delivery.in', { count: came.things }) : t('pallet.onItsWay', { plant: own(plant, locale) })}</strong>
          <span className="fw-wh-sub">{dotted([model.page?.transfer.number, came?.labels ? t('delivery.labels', { count: came.labels }) : null], locale)}</span>
        </span>
      </section>
      {came && came.missing.length > 0 ? (
        <section className="fw-wh-head">
          {came.missing.map((part, index) => (
            <p key={index} className="fw-wh-trouble">
              <CircleAlert aria-hidden="true" />
              {t('delivery.missing', { thing: own(part.name, locale), quantity: amount(tu, part.quantity, part.uom, locale) })}
            </p>
          ))}
          {told ? (
            <p className="fw-wh-told" role="status">
              {told === 'told' ? <Check aria-hidden="true" /> : told === 'saved' ? <CloudUpload aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
              {t(told === 'told' ? 'tell.told' : told === 'saved' ? 'tell.saved' : told === 'sending' ? 'busy' : 'delivery.notTold')}
            </p>
          ) : null}
        </section>
      ) : null}
      {came && came.placed.length > 0 ? (
        <section className="fw-wh-head">
          <strong>{t('delivery.putThem')}</strong>
          <ul className="fw-wh-put">
            {came.placed.map((part, index) => (
              <li key={index}>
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
      {came && came.toMark.length > 0 ? (
        <section className="fw-wh-head">
          <strong>{t('pallet.mark')}</strong>
          <ul className="fw-wh-put">
            {came.toMark.map((part) => (
              <li key={part.code}>
                <span className="fw-wh-words">
                  <bdi>{part.name}</bdi>
                  {part.old ? (
                    <span className="fw-wh-sub">
                      {t('pallet.old')} <bdi dir="ltr">{part.old}</bdi>
                    </span>
                  ) : null}
                </span>
                <bdi dir="ltr" className="fw-wh-code">
                  {part.code}
                </bdi>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {came?.labels ? <p className="fw-wh-note"><Info aria-hidden="true" />{t('pallet.relabel')}</p> : null}
    </>
  )
}
