'use client'

import { Check, CircleAlert, ClipboardList, CloudOff, Hand, PackageCheck, PackageOpen, RotateCcw, ScanLine, Truck, Warehouse } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, departmentToneOf } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { HomeSection } from '../../basket/home/view/HomeSection'
import { deptOf } from '../../basket/model'
import { floorTime } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import type { WarehouseTask } from '../../tasks/mywork/warehouse/model'
import type { MaterialCall, WarehouseHome } from '../api'
import { callsInOrder, todoOf, TODO_OPEN, type Todo } from '../model'
import { amount, dotted, own, TodoRow, WAREHOUSE_NS } from './parts'
import { type NoticeHeld } from '../../model'

/**
 * The warehouse on a phone: first who waits for material (a worker's call, only read, with the way to give it), then the big Scan, then ONE
 * list of what to do, the most urgent first. A part with nothing in it is not there; a part that could not be read says so. View only.
 */

export type WarehouseHomeState = 'loading' | 'ready' | 'offline' | 'unavailable'
export interface WarehouseHomeModel {
  readonly frame: FrameModel
  readonly state: WarehouseHomeState
  readonly home: WarehouseHome | null
  /** The whole list is open. */
  readonly all: boolean
  readonly scanHeld?: NoticeHeld
  /** "At the warehouse today?", once: they stood there last time. */
  readonly asks?: boolean
  /** The answer could not be told to the office. */
  readonly askFailed?: boolean
  readonly online?: boolean
}
export type WarehouseHomeAction =
  | { readonly type: 'scan' | 'here' | 'elsewhere' }
  | { readonly type: 'give'; readonly workOrderId: string }
  | { readonly type: 'delivery'; readonly id: string; readonly number: string }
  | { readonly type: 'putAway'; readonly task: WarehouseTask | null }
  | { readonly type: 'send' }
  | { readonly type: 'comesBack' }
  | { readonly type: 'customer'; readonly id: string }
  | { readonly type: 'pallet'; readonly id: string }
  | { readonly type: 'noOrder' }
  | { readonly type: 'count'; readonly code: string; readonly countId: string }
  | { readonly type: 'all' }
  | { readonly type: 'retry' }

export function WarehouseHomeView({ model, onAction, onFrame }: { readonly model: WarehouseHomeModel; readonly onAction: (action: WarehouseHomeAction) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tf = useT('floor')
  const fw = useFloorWords(WAREHOUSE_NS)
  const { home } = model
  const locale = model.frame.locale ?? 'en'
  const rtl = locale === 'ur'
  const todo = home ? todoOf(home) : []
  const hidden = home?.give?.more ?? 0
  const palletsMore = (home?.transfers?.comes.more ?? 0) + (home?.transfers?.goes.more ?? 0)
  const shown = model.all ? todo : todo.slice(0, TODO_OPEN)
  // Two deliveries of one supplier on a day: the number on the paper tells them apart.
  const twice = new Set((home?.comesIn?.rows ?? []).filter((row, at, rows) => rows.some((other, index) => index !== at && other.supplier === row.supplier)).map((row) => row.id))
  const calls = callsInOrder(home?.calls ?? [])
  const waiting = calls.filter((call) => call.givenAt === null).length
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame}>
      <div className="fw-bk-stack fw-home fw-wh">
        {model.asks ? (
          <section className="fw-wh-ask" aria-label={t('ask.title')}>
            <strong>{t('ask.title')}</strong>
            {model.askFailed ? <span role="alert">{t('unavailable')}</span> : null}
            <div className="fw-wh-two">
              <FloorButton size="lg" variant="primary" icon={<Check />} heldReason={model.online === false ? t('ask.needsNetwork') : null} onClick={() => onAction({ type: 'here' })}>
                {fw('ask.yes')}
              </FloorButton>
              <FloorButton size="lg" variant="secondary" onClick={() => onAction({ type: 'elsewhere' })}>
                {fw('ask.no')}
              </FloorButton>
            </div>
          </section>
        ) : null}
        {calls.length > 0 ? (
          <HomeSection id="fw-wh-calls" words={fw('calls.title')} count={waiting > 0 ? waiting : null} tone={waiting > 0 ? 'red' : 'emerald'}>
            <ul className="fw-bkc-list">
              {calls.map((call) => (
                <li key={call.id}>
                  <CallCard call={call} locale={locale} onGive={() => onAction({ type: 'give', workOrderId: call.workOrderId! })} />
                </li>
              ))}
            </ul>
          </HomeSection>
        ) : null}
        <FloorButton size="lg" variant="primary" block className="fw-scanbtn fw-wh-scan" icon={<ScanLine />} heldReason={model.scanHeld ? tf(model.scanHeld) : null} onClick={() => onAction({ type: 'scan' })}>
          {fw('scanPress')}
        </FloorButton>
        {home && home.unread.length > 0 ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            {t('unread', { parts: home.unread.map((part) => t(`part.${part}`)).join(', ') })}
          </p>
        ) : null}
        {home && todo.length > 0 ? (
          <HomeSection id="fw-wh-todo" words={fw('todo')} count={todo.length + hidden} tone="slate">
            <ul className="fw-bkc-list">
              {shown.map((entry) => (
                <li key={keyOf(entry)}>
                  <Row entry={entry} number={entry.kind === 'delivery' && twice.has(entry.row.id)} locale={locale} rtl={rtl} onAction={onAction} />
                </li>
              ))}
            </ul>
            {!model.all && todo.length > shown.length ? (
              <FloorButton size="md" variant="secondary" block onClick={() => onAction({ type: 'all' })}>
                {fw('more', { count: todo.length - shown.length })}
              </FloorButton>
            ) : null}
            {hidden > 0 && (model.all || todo.length === shown.length) ? <p className="fw-floor-muted">{t('manyMore', { count: hidden })}</p> : null}
          </HomeSection>
        ) : null}
        {home && todo.length === 0 && home.unread.length === 0 ? <FloorState tone="success" icon={<Check />} title={t('empty.title')} text={t('empty.body')} /> : null}
        {home?.comesIn ? (
          <FloorButton size="lg" variant="secondary" block icon={<Truck />} onClick={() => onAction({ type: 'noOrder' })}>
            {fw('noOrder')}
          </FloorButton>
        ) : null}
        {(home?.comesIn?.customersMore ?? 0) > 0 ? <p className="fw-floor-muted">{t('customer.more', { count: home!.comesIn!.customersMore! })}</p> : null}
        {palletsMore > 0 ? <p className="fw-floor-muted">{t('pallet.more', { count: palletsMore })}</p> : null}
        {home?.comesIn && home.comesIn.later > 0 ? <p className="fw-floor-muted">{t('delivery.later', { count: home.comesIn.later })}</p> : null}
        {!home && model.state === 'loading' ? <FloorState tone="info" icon={<Warehouse />} title={t('loading')} busy /> : null}
        {!home && model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={t('offline')} /> : null}
        {!home && model.state === 'unavailable' ? (
          <FloorState tone="warning" icon={<CircleAlert />} title={t('unavailable')} alert>
            <FloorButton size="lg" variant="primary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {fw('again')}
            </FloorButton>
          </FloorState>
        ) : null}
      </div>
    </FloorFrameView>
  )
}

/** A number is never cut at its line: it is read against a label. */
const whole = (code: string): string => code.replaceAll('-', '-\u2060')

const keyOf = (entry: Todo): string => (entry.kind === 'give' ? `give-${entry.row.workOrderId}` : entry.kind === 'delivery' ? `delivery-${entry.row.id}` : entry.kind === 'customer' ? `customer-${entry.row.id}` : entry.kind === 'pallet' ? `pallet-${entry.row.id}` : entry.kind === 'count' ? `count-${entry.row.countId}-${entry.row.locationId}` : entry.kind)

function Row({ entry, number, locale, rtl, onAction }: { readonly entry: Todo; readonly number: boolean; readonly locale: string; readonly rtl: boolean; readonly onAction: (action: WarehouseHomeAction) => void }) {
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  switch (entry.kind) {
    case 'give': {
      const { row } = entry
      const to = deptOf(row.to, locale)
      const name = row.basket ?? row.number
      // How much is short is said of what is not here; what waits for Quality is named alone: its number would be the need, not what lies here.
      const words = (rows: typeof row.missing, much = true) => {
        const all = rows.map((thing) => [own([thing.name, thing.colour].filter(Boolean).join(' '), locale), much ? `(${amount(tu, thing.quantity, thing.uom, locale)})` : null].filter(Boolean).join(' '))
        return all.length > 2 ? `${all.slice(0, 2).join(', ')} +${all.length - 2}` : all.join(', ')
      }
      const missing = row.missing.filter((thing) => !thing.waitsForQuality)
      const waits = row.missing.filter((thing) => thing.waitsForQuality)
      return (
        <TodoRow
          icon={<Hand />}
          tone={row.nothingHere ? 'slate' : 'orange'}
          rtl={rtl}
          title={t('give.row', { name: own(whole(name), locale) })}
          sub={dotted([row.product, t('things', { count: row.things }), to ? t('give.to', { place: to.shortName }) : null], locale)}
          warn={[missing.length > 0 ? t('give.missing', { things: words(missing) }) : null, waits.length > 0 ? t('give.waits', { things: words(waits, false) }) : null].filter(Boolean).join('. ') || null}
          onOpen={() => onAction({ type: 'give', workOrderId: row.workOrderId })}
        />
      )
    }
    case 'delivery': {
      const { row } = entry
      return (
        <TodoRow
          icon={<Truck />}
          tone="blue"
          rtl={rtl}
          title={t(row.late ? 'delivery.late' : row.due === null ? 'delivery.some' : 'delivery.today')}
          sub={dotted([row.supplier, number ? whole(row.number) : null, t('things', { count: row.things })], locale)}
          onOpen={() => onAction({ type: 'delivery', id: row.id, number: row.number })}
        />
      )
    }
    case 'customer':
      return (
        <TodoRow
          icon={<PackageOpen />}
          tone="blue"
          rtl={rtl}
          title={t('customer.row')}
          sub={dotted([t('customer.for', { order: own(whole(entry.row.number), locale) }), entry.row.things > 1 ? `${entry.row.first} +${entry.row.things - 1}` : entry.row.first], locale)}
          onOpen={() => onAction({ type: 'customer', id: entry.row.id })}
        />
      )
    case 'pallet':
      return (
        <TodoRow
          icon={<Truck />}
          tone="blue"
          rtl={rtl}
          title={t(entry.comes ? (entry.row.late ? 'pallet.rowLate' : 'pallet.row') : 'pallet.rowGoes', { plant: own(entry.row.plant, locale) })}
          sub={dotted([whole(entry.row.number), entry.row.things > 1 ? `${entry.row.first} +${entry.row.things - 1}` : entry.row.first], locale)}
          onOpen={() => onAction({ type: 'pallet', id: entry.row.id })}
        />
      )
    case 'comesBack':
      return <TodoRow icon={<PackageOpen />} tone="blue" rtl={rtl} title={t('back.row', { count: entry.count })} sub={t('back.sub')} onOpen={() => onAction({ type: 'comesBack' })} />
    case 'putAway': {
      const { first } = entry
      const what = [first.item?.name, first.colour?.name].filter(Boolean).join(' ')
      return (
        <TodoRow
          icon={<Warehouse />}
          tone="emerald"
          rtl={rtl}
          title={t('putAway.row', { count: entry.count })}
          sub={dotted([what, first.to ? t('putAway.to', { place: own(first.to.code, locale) }) : null], locale)}
          onOpen={() => onAction({ type: 'putAway', task: entry.count === 1 ? first : null })}
        />
      )
    }
    case 'send':
      return <TodoRow icon={<PackageCheck />} tone="yellow" rtl={rtl} title={t('send.row', { count: entry.boxes })} onOpen={() => onAction({ type: 'send' })} />
    case 'count':
      return <TodoRow icon={<ClipboardList />} tone="purple" rtl={rtl} title={t('count.row', { place: own(entry.row.code, locale) })} sub={t('things', { count: entry.row.things })} onOpen={() => onAction({ type: 'count', code: entry.row.code, countId: entry.row.countId })} />
  }
}

/** A worker's call for material: where, what, since when. It is only read here: nobody at the warehouse answers a call. */
function CallCard({ call, locale, onGive }: { readonly call: MaterialCall; readonly locale: string; readonly onGive: () => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const department = deptOf(call.department, locale)
  const place = department?.shortName ?? call.place
  const known = call.reason !== null && t(`calls.reason.${call.reason}`) !== `calls.reason.${call.reason}`
  const given = call.givenAt !== null
  return (
    <section className={`fw-wh-call ${departmentToneClass(given ? 'emerald' : 'red')}`}>
      <p className="fw-wh-call-head">
        <span className={departmentToneClass(departmentToneOf(department?.tone))}>
          <strong>{t(given ? 'calls.got' : 'calls.waits', { place: own(place, locale) })}</strong>
        </span>
        <span className="fw-wh-sub">{call.minutes < 1 ? t('calls.now') : call.minutes < 60 ? t('calls.minutes', { count: call.minutes }) : t('calls.since', { time: floorTime(call.sentAt, { locale }) })}</span>
      </p>
      {call.words ? (
        <p className="fw-wh-call-words">
          <bdi>{call.words}</bdi>
        </p>
      ) : null}
      <p className="fw-wh-sub">{dotted([known ? t(`calls.reason.${call.reason}`) : null, call.basket, call.coming ? t('calls.coming') : null], locale)}</p>
      {given ? (
        <p className="fw-wh-given">
          <Check aria-hidden="true" />
          {t('calls.given', { time: floorTime(call.givenAt!, { locale }) })}
        </p>
      ) : null}
      {call.workOrderId ? (
        <FloorButton size="lg" variant={given ? 'secondary' : 'primary'} block icon={<Hand />} onClick={onGive}>
          {fw(given ? 'calls.giveMore' : 'calls.give')}
        </FloorButton>
      ) : (
        <p className="fw-wh-sub">{t('calls.noWork')}</p>
      )}
    </section>
  )
}
