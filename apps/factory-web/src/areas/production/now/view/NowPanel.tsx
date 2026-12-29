'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock, Ellipsis, MessageSquare, PauseCircle, Pin, Printer, Route, ShoppingCart, Sparkles, TriangleAlert, Users } from 'lucide-react'
import { FIRST_NOTE_MAX } from '@nexus/factory-domain/production/one-first/rules'
import { Banner, Card, Field, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { departmentToneClass } from '../../../../lib/department/model'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { StoreThumbnail } from '../../../../lib/store-address/StoreThumbnail'
import type { Now, NowBasket, NowFirst, NowRow } from '../api'
import { liftable, panesFor, tickedOf, wantsMaterial, wordsIn, type Pane } from '../model'
import type { NowActions, NowModel } from './NowView'
import { AskPane, GivePane, HoldPane, MovePane, RoutePane } from './panes'
import { askWords, basketFacts, basketWords, nameOf, sinceWords, titleOf, underTitle, type Say } from './words'
import { sized } from '../../../../lib/size'

/**
 * The open order beside the list: what waits for an answer on top (a call, "will be late", a hold, not started), its baskets with who has each,
 * and the six acts for the ticked ones. A person without a right sees who does it, never a dead button.
 */

const PANE_ICON: Readonly<Record<Pane, ReactNode>> = {
  GIVE: <Users size={14} aria-hidden />,
  MOVE: <ArrowRight size={14} aria-hidden />,
  ROUTE: <Route size={14} aria-hidden />,
  HOLD: <PauseCircle size={14} aria-hidden />,
  PRINT: <Printer size={14} aria-hidden />,
  ASK: <MessageSquare size={14} aria-hidden />,
}

export function NowPanel({ model, now, say, actions, print }: { readonly model: NowModel; readonly now: Now; readonly say: Say; readonly actions: NowActions; readonly print: ReactNode }) {
  const { t } = say
  const { row } = model
  if (!row) {
    // Nothing waits: how many go well, and the next day that comes.
    const next = now.rows.flatMap((one) => (one.due && one.due >= now.today ? [one.due] : [])).sort()[0]
    return (
      <Card className="fw-pn-panel fw-pn-calm">
        <h2>{t('calm.title')}</h2>
        <p className="fw-pn-muted">{[t('calm.well', { count: now.rows.length }), next ? t('calm.next', { day: `${next.slice(8, 10)}/${next.slice(5, 7)}` }) : null].filter(Boolean).join(' ')}</p>
      </Card>
    )
  }
  const ticked = tickedOf(row, model.ticks)
  const panes = panesFor(model.rights, row)
  return (
    <Card className="fw-pn-panel" aria-label={titleOf(row, say)}>
      <Button className="fw-pn-back" size="sm" variant="quiet" onClick={actions.onBack}>
        <ArrowLeft size={14} aria-hidden /> {t('panel.back')}
      </Button>
      <header className="fw-pn-head">
        {row.kind === 'CALL' ? null : <StoreThumbnail src={row.picture?.src ?? null} alt="" size="lg" />}
        <span className="fw-pn-what">
          <h2>{titleOf(row, say)}</h2>
          <span className="fw-pn-muted">{underTitle(row, say)}</span>
        </span>
        {row.orderId && model.rights.order ? (
          <Button asChild size="sm">
            <Link href={`${model.prefix}/sales/orders/${encodeURIComponent(row.orderId)}`}>{t('panel.openOrder')}</Link>
          </Button>
        ) : row.workOrders[0] ? (
          <Button asChild size="sm">
            <Link href={`${model.prefix}/production/work-orders/${encodeURIComponent(row.workOrders[0].id)}`}>{t('panel.openWork')}</Link>
          </Button>
        ) : null}
      </header>
      {model.said ? <Banner tone="danger" title={model.said} /> : null}
      <Answers model={model} row={row} say={say} actions={actions} />
      {row.baskets.length > 0 ? (
        <>
          <h3>{t('panel.baskets')}</h3>
          <ul className="fw-pn-baskets">
            {row.baskets.map((basket) => (
              <Basket key={basket.bundleId} basket={basket} repair={row.repair === true} on={model.ticks.includes(basket.bundleId)} model={model} say={say} actions={actions} />
            ))}
          </ul>
        </>
      ) : null}
      {row.baskets.length > 0 && panes.length > 0 ? (
        <section className="fw-pn-acts" aria-label={t('panel.acts')}>
          <h3>{ticked.length === 0 ? t('panel.tickFirst') : t('panel.withTicked', { count: ticked.length })}</h3>
          <div className="fw-pn-six">
            {panes.map((pane) => (
              <Button key={pane} size="sm" active={model.pane === pane} aria-expanded={model.pane === pane} onClick={() => actions.onPane(model.pane === pane ? null : pane, pane === 'ASK' ? askWords(row, t) : '')}>
                {PANE_ICON[pane]} {t(`pane.${pane}`)}
              </Button>
            ))}
          </div>
          {ticked.length === 0 && model.pane !== null && model.pane !== 'ASK' && model.pane !== 'HOLD' ? <p className="fw-pn-muted">{t('panel.tickHint')}</p> : null}
          {model.pane === 'GIVE' ? <GivePane model={model} now={now} row={row} ticked={ticked} say={say} actions={actions} /> : null}
          {model.pane === 'MOVE' && ticked.length > 0 ? <MovePane key={model.ticks.join()} model={model} ticked={ticked} say={say} actions={actions} /> : null}
          {model.pane === 'ROUTE' && ticked.length > 0 ? <RoutePane key={model.ticks.join()} model={model} ticked={ticked} say={say} actions={actions} /> : null}
          {model.pane === 'HOLD' ? <HoldPane model={model} now={now} row={row} ticked={ticked} say={say} actions={actions} /> : null}
          {model.pane === 'PRINT' && ticked.length > 0 ? print : null}
          {model.pane === 'ASK' ? <AskPane model={model} say={say} actions={actions} /> : null}
        </section>
      ) : null}
      {row.baskets.length === 0 && model.pane === 'ASK' ? <AskPane model={model} say={say} actions={actions} /> : null}
    </Card>
  )
}

/** What waits for somebody in the office: one banner each, with its answers. */
function Answers({ model, row, say, actions }: { readonly model: NowModel; readonly row: NowRow; readonly say: Say; readonly actions: NowActions }) {
  const { t, board, locale } = say
  const { rights, busy } = model
  const askSales = row.orderId !== null && rights.ask && !rights.promise
  const lift = liftable(row)
  const quality = row.holds.some((hold) => hold.kind === 'QUALITY')
  return (
    <>
      {row.calls.map((call) => {
        const basket = row.baskets.find((one) => one.bundleId === call.bundleId)
        return (
          <section key={call.id} className="fw-pn-answer">
            <Banner tone="danger" icon={<TriangleAlert size={16} aria-hidden />} title={wordsIn(call.words, locale)}>
              {[t('why.asks', { name: call.by ?? t('floor'), since: sinceWords(call.sentAt, say) ?? '' }), call.place, basket ? nameOf(basket) : null, call.note, call.status === 'ON_THE_WAY' ? t('call.isOnTheWay') : null].filter(Boolean).join(' · ')}
              {call.designer ? <p>{t('call.designer')}</p> : null}
            </Banner>
            <div className="fw-pn-buttons">
              {rights.answer && call.status !== 'ON_THE_WAY' ? (
                <Button disabled={busy} onClick={() => actions.onAnswer(call, 'on-the-way')}>
                  <ArrowRight size={14} aria-hidden /> {t('call.onMyWay')}
                </Button>
              ) : null}
              {rights.answer ? (
                <Button variant="primary" disabled={busy} onClick={() => actions.onAnswer(call, 'solve')}>
                  <Check size={14} aria-hidden /> {t('call.solved')}
                </Button>
              ) : null}
              {wantsMaterial(call) && model.canBuy ? (
                <Button onClick={actions.onBuy}>
                  <ShoppingCart size={14} aria-hidden /> {t('ask.buy')}
                </Button>
              ) : null}
              {askSales && !wantsMaterial(call) ? (
                <Button onClick={() => actions.onPane('ASK', t('ask.call', { order: row.number ?? '', words: wordsIn(call.words, locale) }))}>
                  <MessageSquare size={14} aria-hidden /> {t('ask.sales')}
                </Button>
              ) : null}
              {rights.answer ? null : <span className="fw-pn-muted">{t('call.whoAnswers')}</span>}
            </div>
          </section>
        )
      })}
      {row.lates.map((late) => (
        <section key={late.id} className="fw-pn-answer">
          <Banner tone="warning" icon={<Clock size={16} aria-hidden />} title={t(late.state === 'OPEN' ? 'late.floorSays' : late.state === 'KEPT' ? 'late.kept' : 'late.changed', { count: late.days })}>
            {[board(`lateReason.${late.reason}`), late.by ?? t('floor'), sinceWords(late.at, say), late.state === 'OPEN' ? t('late.notKnown') : null].filter(Boolean).join(' · ')}
          </Banner>
          <div className="fw-pn-buttons">
            {rights.promise && row.orderId && late.state !== 'KEPT' ? (
              <Button disabled={busy} onClick={() => actions.onDateHolds(late)}>
                <Check size={14} aria-hidden /> {t('late.holds')}
              </Button>
            ) : null}
            {rights.promise && row.orderId ? (
              <Button variant={late.state === 'OPEN' ? 'primary' : 'secondary'} disabled={busy} onClick={() => actions.onPromise(late)}>
                <CalendarDays size={14} aria-hidden /> {t('late.change')}
              </Button>
            ) : null}
            {askSales && late.state === 'OPEN' ? <AskSalesButton row={row} say={say} actions={actions} /> : null}
            {late.reason === 'MATERIAL' && late.state === 'OPEN' && model.canBuy ? (
              <Button onClick={actions.onBuy}>
                <ShoppingCart size={14} aria-hidden /> {t('ask.buy')}
              </Button>
            ) : null}
          </div>
        </section>
      ))}
      {row.late?.why === 'DAY_OVER' && row.reason !== 'READY' ? (
        <section className="fw-pn-answer">
          <Banner tone="danger" icon={<Clock size={16} aria-hidden />} title={t('late.over', { count: row.late.days })} />
          <div className="fw-pn-buttons">
            {rights.promise && row.orderId ? (
              <Button disabled={busy} onClick={() => actions.onPromise(null)}>
                <CalendarDays size={14} aria-hidden /> {t('late.change')}
              </Button>
            ) : askSales && !row.lates.some((late) => late.state === 'OPEN') ? (
              <AskSalesButton row={row} say={say} actions={actions} />
            ) : null}
          </div>
        </section>
      ) : null}
      {row.holds.length > 0 ? (
        <section className="fw-pn-answer">
          <Banner tone="warning" icon={<PauseCircle size={16} aria-hidden />} title={t('why.HOLD')}>
            {[...new Set(row.holds.map((hold) => [wordsIn(hold.words, locale), sinceWords(hold.since, say)].filter(Boolean).join(' · ')))].map((words) => (
              <p key={words}>{words}</p>
            ))}
            {quality ? <p>{t('hold.qualityLets')}</p> : null}
          </Banner>
          {rights.hold && lift.length > 0 ? (
            <div className="fw-pn-buttons">
              <Button variant="primary" disabled={busy} onClick={actions.onLetGo}>
                <Check size={14} aria-hidden /> {t('hold.letGo')}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      {row.firsts.filter((first) => first.step !== 'MAKING' || first.lost).map((first, index) => (
        <FirstPiece key={first.id + first.step} model={model} row={row} first={first} stops={index === 0} say={say} actions={actions} />
      ))}
      {row.firsts.length > 0 && row.others > 0 && rights.start && row.orderId && row.reason !== 'TO_START' ? (
        <section className="fw-pn-answer">
          <p className="fw-pn-muted">{t('first.others', { count: row.others })}</p>
          <div className="fw-pn-buttons">
            <Button onClick={actions.onStart}>
              <Printer size={14} aria-hidden /> {t('act.START')}
            </Button>
          </div>
        </section>
      ) : null}
      {row.reason === 'TO_START' ? (
        <section className="fw-pn-answer">
          <p className="fw-pn-muted">{t('start.line')}</p>
          <div className="fw-pn-buttons">
            {rights.start && row.orderId ? (
              <Button variant="primary" onClick={actions.onStart}>
                <Printer size={14} aria-hidden /> {t('act.START')}
              </Button>
            ) : null}
            {rights.start && row.orderId && row.oneFirst && (row.firsts.length === 0 || row.others > 1) ? (
              <Button onClick={actions.onOneFirst}>
                <Sparkles size={14} aria-hidden /> {t('start.oneFirst')}
              </Button>
            ) : null}
            {rights.start && row.orderId ? null : (
              <span className="fw-pn-muted">{t('start.who')}</span>
            )}
          </div>
        </section>
      ) : null}
      {row.toStart > 0 && row.orderId ? (
        <section className="fw-pn-answer">
          <Banner tone="warning" title={t('why.PART_LEFT', { count: row.toStart })}>
            <p>{t('partLeft.line', { count: row.toStart })}</p>
            {model.restStops.map((stop) => (
              <p key={stop}>{stop}</p>
            ))}
          </Banner>
          <div className="fw-pn-buttons">
            {rights.start ? (
              <Button variant="primary" disabled={busy} onClick={() => actions.onMakeRest(false)}>
                <Printer size={14} aria-hidden /> {t('act.START_REST')}
              </Button>
            ) : (
              <span className="fw-pn-muted">{t('start.who')}</span>
            )}
          </div>
        </section>
      ) : null}
      {row.leftOut > 0 && row.orderId ? (
        <section className="fw-pn-answer">
          <Banner tone="warning" title={t('why.leftOut', { count: row.leftOut })}>
            <p>{t('leftOut.line', { count: row.leftOut })}</p>
          </Banner>
          <div className="fw-pn-buttons">
            <Button asChild>
              <Link href={`${model.prefix}/sales/orders/${encodeURIComponent(row.orderId)}?tab=lines`}>{t('leftOut.open')}</Link>
            </Button>
          </div>
        </section>
      ) : null}
      {row.reason === 'READY' ? <p className="fw-pn-muted">{t(row.repair ? 'why.repairNext' : rights.ship ? 'ready.ship' : 'act.warehouse')}</p> : null}
      {row.reason === 'NO_TEAM' && !rights.team ? <p className="fw-pn-muted">{t('team.who')}</p> : null}
    </>
  )
}

/** The one piece that was made first: what the customer says to it, then the rest in one press. Who may not write the answer asks Sales. */
function FirstPiece({ model, row, first, stops, say, actions }: { readonly model: NowModel; readonly row: NowRow; readonly first: NowFirst; /** Why the rest did not start is said once. */ readonly stops: boolean; readonly say: Say; readonly actions: NowActions }) {
  const { t } = say
  const { rights, busy } = model
  const [words, setWords] = useState<string | null>(null)
  const said = words?.trim() ?? ''
  // A piece nobody makes any more has no answer to wait for.
  const answers = first.step !== 'YES' && !(first.lost && first.step === 'MAKING')
  return (
    <section className="fw-pn-answer">
      <Banner tone={first.other || first.lost || first.step === 'CHANGE' ? 'warning' : first.step === 'YES' ? 'success' : 'info'} icon={<Sparkles size={16} aria-hidden />} title={t(first.lost && first.step === 'MAKING' ? 'first.lost' : first.other ? 'why.FIRST_OTHER' : first.step === 'YES' ? 'first.yes' : first.step === 'CHANGE' ? 'first.change' : 'first.waits')}>
        {row.firsts.length > 1 ? <p>{[first.label, sized(first.size)].filter(Boolean).join(' · ')}</p> : null}
        {first.other ? <p>{first.other[say.locale === 'it' ? 'it' : 'en']}</p> : null}
        {first.note ? <p>{first.note}</p> : null}
        {first.ask && !first.lost ? <p>{first.ask[say.locale === 'it' ? 'it' : 'en']}</p> : null}
      </Banner>
      {stops && model.restStops.length > 0 ? (
        <Banner tone="danger" title={t('first.stopped')}>
          {model.restStops.map((stop) => (
            <p key={stop}>{stop}</p>
          ))}
        </Banner>
      ) : null}
      {words !== null ? (
        <Field label={t('first.words')}>
          <Textarea rows={2} maxLength={FIRST_NOTE_MAX} autoFocus value={words} onChange={(event) => setWords(event.target.value)} />
        </Field>
      ) : null}
      <div className="fw-pn-buttons">
        {first.step === 'YES' && rights.start ? (
          <Button variant="primary" disabled={busy} onClick={() => actions.onMakeRest(false)}>
            <Printer size={14} aria-hidden /> {t('first.rest')}
          </Button>
        ) : null}
        {words !== null ? (
          <Button variant="primary" disabled={busy} heldReason={said === '' ? t('first.write') : null} onClick={() => actions.onFirstAnswer(first, 'CHANGE', said)}>
            <Check size={14} aria-hidden /> {t('first.save')}
          </Button>
        ) : null}
        {rights.promise && answers && words === null && first.ask ? (
          <>
            <Button variant="primary" disabled={busy} onClick={() => actions.onFirstAnswer(first, 'SAID_YES', null, true)}>
              <Check size={14} aria-hidden /> {t('first.saysChanged')}
            </Button>
            <Button disabled={busy} onClick={() => actions.onFirstAnswer(first, 'SAID_YES', null, false)}>
              <Check size={14} aria-hidden /> {t('first.saysAsItWas')}
            </Button>
          </>
        ) : null}
        {rights.promise && answers && words === null && !first.ask ? (
          <Button variant="primary" disabled={busy} onClick={() => actions.onFirstAnswer(first, 'SAID_YES', null)}>
            <Check size={14} aria-hidden /> {t('first.says')}
          </Button>
        ) : null}
        {rights.promise && first.step === 'WAITS' && !first.lost && words === null ? (
          <Button disabled={busy} onClick={() => setWords('')}>
            <MessageSquare size={14} aria-hidden /> {t('first.changes')}
          </Button>
        ) : null}
        {rights.promise && (first.step === 'YES' || first.step === 'CHANGE') && !(first.lost && first.step === 'CHANGE') ? (
          <Button disabled={busy} onClick={() => actions.onFirstAnswer(first, 'MAKING', null)}>
            <ArrowLeft size={14} aria-hidden /> {t(first.step === 'CHANGE' ? 'first.again' : 'first.back')}
          </Button>
        ) : null}
        {rights.start && (first.step === 'CHANGE' || first.lost || first.other) && words === null ? (
          <Button variant={first.lost ? 'primary' : 'secondary'} disabled={busy} onClick={() => actions.onAnotherFirst(first)}>
            <Sparkles size={14} aria-hidden /> {t('first.another')}
          </Button>
        ) : null}
        {rights.start && (first.step === 'WAITS' || first.step === 'CHANGE') && !first.lost && words === null ? (
          <Button variant="quiet" disabled={busy} onClick={() => actions.onMakeRest(true)}>
            {t('first.restAnyway')}
          </Button>
        ) : null}
        {!rights.promise && rights.ask && first.step !== 'YES' && !first.lost ? <AskSalesButton row={row} say={say} actions={actions} /> : null}
        {!rights.promise && !rights.ask && first.step !== 'YES' ? <span className="fw-pn-muted">{t('first.who')}</span> : null}
        {first.step === 'YES' && !rights.start ? <span className="fw-pn-muted">{t('first.whoRest')}</span> : null}
      </div>
    </section>
  )
}

function AskSalesButton({ row, say, actions }: { readonly row: NowRow; readonly say: Say; readonly actions: NowActions }) {
  return (
    <Button variant="primary" onClick={() => actions.onPane('ASK', askWords(row, say.t))}>
      <MessageSquare size={14} aria-hidden /> {say.t('ask.sales')}
    </Button>
  )
}

function Basket({ basket, repair, on, model, say, actions }: { readonly basket: NowBasket; readonly repair: boolean; readonly on: boolean; readonly model: NowModel; readonly say: Say; readonly actions: NowActions }) {
  const { t } = say
  const { rights, prefix } = model
  const name = nameOf(basket)
  const department = basket.departmentId ? say.departments.get(basket.departmentId) : undefined
  const record = `${prefix}/production/bundles/${encodeURIComponent(basket.bundleId)}`
  const items: MenuItemDef[] = [
    ...(rights.give && !basket.ready ? [{ id: 'first', label: t(basket.first ? 'basket.notFirst' : 'basket.first'), icon: <Pin size={14} aria-hidden />, onSelect: () => actions.onFirst(basket) }] : []),
    ...(rights.history ? [{ id: 'who', label: t('basket.whoHadIt'), href: `${prefix}/production/history?q=${encodeURIComponent(basket.code)}` }] : []),
    ...(rights.bundle
      ? [
          { id: 'count', label: t('basket.countWrong'), href: `${record}?tab=scans` },
          { id: 'label', label: t('basket.printLabel'), href: `${record}?tab=ticket` },
        ]
      : []),
    ...(rights.scrap ? [{ id: 'again', label: t('basket.makeAgain'), href: `${prefix}/production/scrap` }] : []),
  ]
  return (
    <li className="fw-pn-basket" data-on={on || undefined}>
      <Checkbox checked={on} aria-label={t('basket.tick', { code: name })} onChange={(event) => actions.onTicks(event.target.checked ? [...model.ticks, basket.bundleId] : model.ticks.filter((id) => id !== basket.bundleId))} />
      <span className="fw-pn-what">
        <span>
          <b>
            <bdi>{name}</bdi>
          </b>{' '}
          <span className="fw-pn-muted">{basketFacts(basket, t)}</span>
          {basket.first ? (
            <span className={`fw-pn-first ${departmentToneClass('violet')}`}>
              <Pin size={11} aria-hidden /> {t('basket.isFirst')}
            </span>
          ) : null}
        </span>
        <span className="fw-pn-muted">{basketWords(basket, say, repair)}</span>
      </span>
      {basket.ready || !department ? null : <DeptChip dept={department} />}
      {items.length > 0 ? <Menu align="right" label={<Ellipsis size={15} aria-hidden />} triggerProps={{ 'aria-label': t('basket.more', { code: name }), className: 'nds-btn quiet sm' }} items={items} /> : null}
    </li>
  )
}
