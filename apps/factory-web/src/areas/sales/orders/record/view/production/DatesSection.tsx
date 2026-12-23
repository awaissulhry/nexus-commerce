'use client'

import type { ReactNode } from 'react'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { CalendarDays, Layers } from 'lucide-react'
import { useFlowWords } from '../../flow-words' // owr-s2-4 step 4 (M-46)
import { type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDayTime } from '../../../../../../lib/i18n/format' // owr-s2-27: formatDayTime for "since 26/11"
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import { dayInstant, promiseHeld } from '../../../model'
import { amendHeld } from '../../../daily-model'
import { NAMESPACE as DEPTH } from '../../../depth/model'
import { RePromiseNotices } from '../../links/view/OrderLinks'
import { orderWaitingOf, readOf, stepsThroughOf } from '../../overview/model'
import { ageWordsOf, decideDialogOf, planningGateHref, refusedDatesOf } from '../../overview/dates'
import { gateDatesOf } from '../../overview/dates' // owr-s2-16: the gates block only when the order has gates
import { LateFlag, ShipSteps } from '../overview/FlowParts' // owr-s2-16: the six steps to shipping (prototype rec.js stepsLine); owr-buildc-f5 (W15): the Late flag
import { lifeOfOrder } from '../../band/model' // owr-s2-16
import '../overview/flow-parts.css' // owr-s2-16: the design's kv and steps chips
import { byLineOf, onTimeOf } from '../../production/by-line'
import { keyDatesOf, type ReadyTile } from '../../production/dates'
import { promiseHistoryOf } from '../../production/history'
import { promiseSinceOf } from '../../production/history' // owr-buildc-f5f6s (W15): the SET row, else the order's confirm time
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { DiscussDoor } from '../Discuss'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { LineMenuButton } from '../LineMenu'
import { Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { PromiseHistory } from './PromiseHistory'
import { StepsBlock } from './StepsBlock'
import { printedOnceOf } from '../../print/model' // owr-s2-reprint: the Printed step reads the ONE first-print fact
import { stillPacking } from '../../production/flow-now'
import { lateOfOrder } from '../../../../../../lib/production/late'

/**
 * F-PT-201 … F-PT-204 (order PRODUCTION tab, 10-design §5) — "Dates & plan" (#dates): Dates, Milestones and Promise moves in ONE
 * section. The head says the promise, what the plan says and the gap — no second health word (Production now's). Block A: the key
 * dates side by side, each with its own door (Customer asked · We promised: their ONE dialogs, hidden without orders.manage and held
 * in words by the order's state; Plan says ready: the line forecast and Planning ›; Customer sees; Shipped), then planning's new-date
 * proposal (Accept / Decline… — the same notices the page banner showed: on this tab they live here) and a new date the customer
 * refused (Decide…). Block B: the steps (StepsBlock). Block C: by line. Block D: the promise history (PromiseHistory) — beside by
 * line when the section is wide and the promise moved, else under it.
 */
export function DatesSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const locale = useLocale()
  const read = readOf(model.production)
  const headline = read?.headline ?? null
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const keys = keyDatesOf(order, read, headline)
  const busy = model.busy ? t('held.busy') : null
  const promiseWait = promiseHeld(order, model.can)
  const requestedWait = amendHeld(order, model.can)
  const gap = keys.ready.kind === 'day' && keys.ready.days !== null && keys.ready.days !== 0 ? (keys.ready.days > 0 ? d('forecast.short', { count: keys.ready.days }) : d('forecast.spare', { count: -keys.ready.days })) : null
  const answer = keys.promised ? [t('productionTab.dates.answerPromised', { date: day(keys.promised.date) }), keys.ready.kind === 'day' ? t('productionTab.dates.answerReady', { date: day(keys.ready.date) }) : null, gap].filter(Boolean).join(' · ') : t('productionTab.dates.answerNoPromise')
  // F-OO-143: the refused new dates come from the ONE waiting list (the same call as Overview's card and the band).
  const waiting = orderWaitingOf(order, model, locale)
  const refused = waiting.status === 'ready' ? refusedDatesOf(waiting.dates, model.today) : []
  const moved = promiseHistoryOf(order.promiseHistory).moves.length > 0

  const readyWords = (ready: ReadyTile): { value: string; tag: ReactNode } => {
    if (ready.kind === 'reading') return { value: d('forecast.reading'), tag: null }
    if (ready.kind === 'withheld') return { value: t('productionTab.dates.readyWithheld'), tag: null }
    if (ready.kind === 'none') return { value: t('dates.planNone'), tag: null }
    const days = ready.days
    // B7: short (danger) or spare (success) against the promise, in the forecast's own words.
    return { value: day(ready.date), tag: days === null || days === 0 ? null : <Tag tone={days > 0 ? 'danger' : 'success'}>{d(days > 0 ? 'forecast.short' : 'forecast.spare', { count: Math.abs(days) })}</Tag> }
  }
  const ready = readyWords(keys.ready)
  const sees = keys.sees
  const tiles: { id: string; label: string; value: string; words?: boolean; sub?: ReactNode; door?: ReactNode }[] = [
    {
      id: 'asked',
      label: t('productionTab.dates.asked'),
      value: keys.asked ? day(keys.asked) : '—',
      // The requested date's ONE dialog (an amendment that applies at once) — hidden without orders.manage (L9), held by the state.
      door: model.can.manage ? (
        <Button size="sm" variant="quiet" heldReason={busy ?? (requestedWait ? t(requestedWait.key, requestedWait.params) : null)} onClick={() => actions?.onRequestedChange?.()}>
          {t('doors.change')}
        </Button>
      ) : undefined,
    },
    {
      id: 'promised',
      label: t('productionTab.dates.promised'),
      value: keys.promised ? day(keys.promised.date) : '—',
      sub: keys.promised ? (keys.promised.moves > 0 ? [t('productionTab.dates.moved', { count: keys.promised.moves }), keys.promised.first ? t('productionTab.dates.first', { date: day(keys.promised.first) }) : null].filter(Boolean).join(' · ') : t('productionTab.dates.neverMoved')) : undefined,
      // The ONE promise dialog (the whole order or chosen lines; its hint says the portal tells the customer, B14). owr-s2-4 step 4
      // (M-46): on the real page its door is "Change the promise…" in the section's head (the design's way in), not in the tile.
      door: model.can.manage && !model.flow ? (
        <Button size="sm" variant="quiet" heldReason={busy ?? (promiseWait ? t(promiseWait.key, promiseWait.params) : null)} onClick={() => actions?.onDialog?.({ kind: 'promise' })}>
          {t('doors.change')}
        </Button>
      ) : undefined,
    },
    {
      id: 'ready',
      label: t('dates.planSays'),
      value: ready.value,
      words: keys.ready.kind !== 'day',
      sub: ready.tag,
      door: model.gateActs?.can.view ? (
        <a className="fw-pt-link" href={planningGateHref(model.prefix, order.number, null)}>
          {t('productionTab.dates.planning')}
        </a>
      ) : undefined,
    },
    ...(sees.kind === 'unknown'
      ? []
      : [
          {
            id: 'sees',
            label: t('productionTab.dates.sees'),
            value: sees.kind === 'days' ? t('productionTab.dates.seesDays', { cut: sees.cut ? day(sees.cut) : '—', sew: sees.sew ? day(sees.sew) : '—', finish: sees.finish ? day(sees.finish) : '—' }) : t('productionTab.dates.seesPromise'),
            words: true,
          },
        ]),
    {
      id: 'shipped',
      label: t('productionTab.dates.shipped'),
      value:
        keys.shipped.shipments.length === 0
          ? t('productionTab.dates.nothingShipped')
          : keys.shipped.shipments.map((shipment) => `${shipment.number} · ${shipment.deliveredAt ? t('dates.shippedDelivered', { shipped: formatDate(shipment.shippedAt, { locale }), delivered: formatDate(shipment.deliveredAt, { locale }) }) : t('dates.shippedOn', { shipped: formatDate(shipment.shippedAt, { locale }) })}`).join(' · '),
      words: true,
    },
  ]
  const customer = order.party?.legalName ?? ''
  // ---- owr-s2-16 (look round 2 S2-14; prototype rec.js:452-454 "Dates & plan"): the design's face on the real page — "Promised d. Never
  // moved." (or "Moved n times."), Wanted for · Promised · Plan says ready · Customer sees in two columns, the six steps to shipping;
  // under them only what has data: the planning gates (StepsBlock), the lines' own dates when the order has more lines, the promise's moves.
  const f = useFlowWords()
  const flow = !!model.flow
  // owr-s2-27 (look round 3 S2-14; prototype rec.js:453): never moved — "Promised 22/12/2026 since 26/11." (the day the first promise was
  // set, from the order's own promise history; none kept: no "since"). owr-buildc-f5f6s (walk W15; P rec.js:455 the Confirmed time): no SET
  // row — the order's confirm time (the order read's confirmedAt); neither: no "since".
  const setAt = keys.promised ? promiseSinceOf(order, keys.promised.moves) : null
  const flowAnswer = keys.promised ? (
    <>
      {f('owr.dates.promised')} <b>{day(keys.promised.date)}</b>
      {setAt ? ` ${f('owr.dates.since', { date: formatDayTime(setAt, { locale }).slice(0, 5) })}` : ''}. {keys.promised.moves > 0 ? f('owr.dates.moved', { count: keys.promised.moves }) : f('owr.dates.never')}
    </>
  ) : (
    f('owr.dates.none')
  )
  const gatesHere = gateDatesOf(read?.dates ?? null, [], model.today).rows.length > 0
  const manyLines = order.lines.filter((line) => !line.feeKind).length > 1
  // owr-buildc-f5 (W15; P rec.js:455 `tone: late ? 'red' : 'emerald'`): the section is red only while the order is late.
  const late = lateOfOrder(order)
  // ---- end owr-s2-16

  return (
    <Section id="dates" {...sectionMarkOf(model.flow, 'dates')} {...(flow ? { tone: late ? ('red' as const) : ('emerald' as const) } : {})} title={t('productionTab.dates.title')} answer={flow ? flowAnswer : answer} info={<p>{t('productionTab.dates.infoBody')}</p>} buttons={model.flow && model.can.manage ? [<PromiseDoor key="promise" held={busy ?? (promiseWait ? t(promiseWait.key, promiseWait.params) : null)} onOpen={() => actions?.onDialog?.({ kind: 'promise' })} />] : []}>
      {flow ? (
        <>
          <dl className="fw-flow-kv">
            <div>
              <dt>{f('lm.draft.wanted')}</dt>
              <dd>{keys.asked ? day(keys.asked) : '—'}</dd>
            </div>
            <div>
              <dt>{f('lm.facts.promised')}</dt>
              {/* owr-buildc-f5 (W15; P rec.js:456 + ui.js:49): the promised day, then "Late" while the order is late. */}
              <dd>{keys.promised ? <>{day(keys.promised.date)} <LateFlag late={late} /></> : '—'}</dd>
            </div>
            <div>
              <dt>{t('dates.planSays')}</dt>
              <dd>
                {ready.value} {ready.tag}
              </dd>
            </div>
            <div>
              <dt>{t('productionTab.dates.sees')}</dt>
              <dd>{sees.kind === 'days' ? t('productionTab.dates.seesDays', { cut: sees.cut ? day(sees.cut) : '—', sew: sees.sew ? day(sees.sew) : '—', finish: sees.finish ? day(sees.finish) : '—' }) : keys.promised ? day(keys.promised.date) : '—'}</dd>
            </div>
          </dl>
          <ShipSteps life={lifeOfOrder(order, model.flow?.legs ?? null).life} printed={printedOnceOf(order.chain)} packing={order.status === 'READY' && stillPacking(model.flow?.baskets ?? null)} through={order.status === 'PARTLY_SHIPPED' ? stepsThroughOf(order) : null} />
        </>
      ) : null}
      {!flow ? <div className="fw-pt-tiles">
        {tiles.map((tile) => (
          <div key={tile.id} className="fw-pt-tile">
            <span className="fw-pt-label">{tile.label}</span>
            <span className={tile.words ? 'fw-pt-tile-v is-words' : 'fw-pt-tile-v'}>{tile.value}</span>
            {tile.sub ? <span className="fw-pt-sub">{tile.sub}</span> : null}
            {tile.door ? <span className="fw-pt-tile-d">{tile.door}</span> : null}
          </div>
        ))}
      </div> : null}
      {/* Planning's new-date proposals (Accept / Decline…): the page's own notices, here on this tab (the banner steps back). */}
      <RePromiseNotices model={model.links} actions={actions?.links} />
      {/* F-OO-143: a new date the customer refused — Decide… opens the ONE promise dialog with the refusal named. */}
      {refused.map((row) => (
        <p key={row.key} className="fw-pt-hint">
          <span>{[t('waiting.repromise', { customer }), row.age === null ? null : t(ageWordsOf(row.age).key, ageWordsOf(row.age).params)].filter(Boolean).join(' · ')}</span>
          {model.can.manage ? (
            <Button size="sm" variant="quiet" heldReason={busy ?? (promiseWait ? t(promiseWait.key, promiseWait.params) : null)} onClick={() => actions?.onDialog?.(decideDialogOf(row))}>
              {t('dates.decide')}
            </Button>
          ) : null}
        </p>
      ))}
      {!flow || gatesHere ? <StepsBlock order={order} model={model} actions={actions} /> : null}
      {!flow || manyLines || moved ? (
        <div className={moved ? 'fw-pt-cd is-pair' : 'fw-pt-cd'}>
          {!flow || manyLines ? <ByLine order={order} model={model} actions={actions} /> : null}
          {!flow || moved ? <PromiseHistory order={order} model={model} actions={actions} /> : null}
        </div>
      ) : null}
    </Section>
  )
}

/** F-PT-203: by line — Line · Asked · Promised · Ready · On time?, the worst first; charge lines out (one note); sizes fold. */
function ByLine({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const locale = useLocale()
  const read = readOf(model.production)
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const withheld = !read || read.withheld.includes('dates.forecast')
  const view = byLineOf(order, read?.dates ?? null, withheld)
  const promiseWait = promiseHeld(order, model.can)
  const frame = useRecordFrame()
  const dayOf = (value: { date: string; own: boolean } | null) => (value ? (value.own ? day(value.date) : t('dates.asOrder', { date: day(value.date) })) : '—')
  // fx9 N2: the Actions column only when a row has something in it (a Discuss door or a ⋯) — Read-only has neither.
  const mayDiscuss = !!frame?.discuss && model.people?.mayNote !== false
  const withActs = mayDiscuss || !!model.can.manage
  return (
    <div className="fw-pt-blk">
      <h3 className="fw-pt-h3">
        <Layers size={14} aria-hidden /> {t('productionTab.byLine.title')}
      </h3>
      <table className="fw-pt-table">
        <thead>
          <tr>
            <th scope="col">{t('productionTab.byLine.col.line')}</th>
            <th scope="col">{t('productionTab.byLine.col.asked')}</th>
            <th scope="col">{t('productionTab.byLine.col.promised')}</th>
            {!view.withheld ? <th scope="col">{t('productionTab.byLine.col.ready')}</th> : null}
            {!view.withheld ? <th scope="col">{t('dates.col.state')}</th> : null}
            {withActs ? (
              <th scope="col" className="fw-pt-x">
                <span className="fw-pt-sub">{t('wo.col.acts')}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => {
            const onTime = onTimeOf(row)
            const name = t('discuss.line', { seq: row.seq, name: row.label })
            const items: MenuItemDef[] = model.can.manage ? [{ id: 'promise', label: t('productionTab.byLine.changeLine'), disabled: !!promiseWait, description: promiseWait ? t(promiseWait.key, promiseWait.params) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'promise', lineIds: [row.lineId] }) }] : []
            return (
              <tr key={row.lineId} id={`about-SalesOrderLine-${row.lineId}`}>
                <td className="fw-pt-first">
                  {/* F-OP-115: an older address #line-<lineId> still lands on the line's row. */}
                  <span className="fw-so-anchor" id={`line-${row.lineId}`} tabIndex={-1}>
                    {name}
                  </span>
                  {row.sizes.length > 0 ? <span className="fw-pt-sub">{t('productionTab.byLine.sizes', { sizes: row.sizes.map((group) => t('productionTab.byLine.sizeDay', { sizes: group.sizes, date: group.finish ? day(group.finish) : d('forecast.unknown') })).join(' · ') })}</span> : null}
                </td>
                <td data-label={t('productionTab.byLine.col.asked')}>{dayOf(row.asked)}</td>
                <td data-label={t('productionTab.byLine.col.promised')}>{dayOf(row.promised)}</td>
                {!view.withheld ? (
                  <td data-label={t('productionTab.byLine.col.ready')}>
                    {row.ready ? (row.ready.finish ? day(row.ready.finish) : d('forecast.unknown')) : d('forecast.none')}
                    {row.ready ? <span className="fw-pt-sub">{d(`finish.${row.ready.source}`)}</span> : null}
                  </td>
                ) : null}
                {!view.withheld ? <td data-label={t('dates.col.state')}>{onTime ? <Tag tone={onTime.kind === 'short' ? 'danger' : 'success'}>{d(onTime.kind === 'short' ? 'forecast.short' : 'forecast.spare', { count: onTime.days })}</Tag> : null}</td> : null}
                {withActs ? (
                  <td className="fw-pt-x">
                    {/* A line's dates are discussed by its reference (the customer reads its own words, never a price). */}
                    {mayDiscuss ? <DiscussDoor order={order} part={name} target={{ kind: 'SalesOrderLine', id: row.lineId }} align="end" /> : null}
                    {items.length > 0 ? <LineMenuButton label={t('productionTab.byLine.more', { seq: row.seq })} items={items} /> : null}
                  </td>
                ) : null}
              </tr>
            )
          })}
        </tbody>
      </table>
      {view.withheld && read ? <Quiet>{t('productionTab.dates.readyWithheld')}</Quiet> : null}
      {view.charges > 0 ? <p className="fw-pt-hint">{t('productionTab.byLine.charges', { count: view.charges })}</p> : null}
    </div>
  )
}

/** owr-s2-4 step 4 (M-46; prototype rec.js productionTab "Dates & plan"): "Change the promise…" in the head of Dates & plan. */
function PromiseDoor({ held, onOpen }: { readonly held: string | null; readonly onOpen: () => void }) {
  const f = useFlowWords()
  return (
    <Button size="sm" variant="secondary" heldReason={held} onClick={onOpen}>
      <CalendarDays size={14} aria-hidden /> {f('owr.promise.door')}
    </Button>
  )
}
