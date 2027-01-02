'use client'

import { useContext } from 'react' // owr-a-f8b (row 26): the page's windows and the tab's basket window
import { AlertTriangle, Hourglass, Lock, MessageSquare, Printer, Send, Truck, User } from 'lucide-react'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { Pencil } from 'lucide-react' // pt-sc-fx3: a step that may be picked shows it at rest (as Overview's strip)
import { Banner, ProgressBar, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { useSearchParams } from 'next/navigation'
import { formatDate, formatDateTime, formatDayTime } from '../../../../../../lib/i18n/format' // owr-a-f8a: "Update asked · 28/11 14:05"
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { Place } from '../../../../../../lib/stand-still/Place'
import { markActsOf } from '../../../../../../lib/production/health/model'
import { RaiseDialog } from '../../../../../../lib/production/health/view/HealthCard'
import { HealthPill } from '../../../../../../lib/production/view/HealthPill'
import { stageSteps, type PlainStage, type StageStripInput } from '../../../../../../lib/production/model'
import { WaitingOnPill } from '../../../../../../lib/production/view/WaitingOnPill'
import { useProductionWords } from '../../../../../../lib/production/words'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { tabHref } from '../../../../../_shared/record-frame/address'
import type { Order } from '../../../api'
import { dayInstant, readyHeld } from '../../../model'
import { readOnlyOnPage } from '../../../model' // F-SC-W3: Read-only — no step is a button
import { bandStepOf } from '../../../model' // owr-a-f8b (row 26): the band's own act decides the ONE next door
import { WaitActsContext } from '../RequestsSection' // owr-a-f8b (row 26): Print and start the work… / Ship… open the band's windows (S2's F3a)
import { BasketWindowContext } from './basket-window' // owr-a-f8b (row 26): "Open the problem" opens that basket's window
import { problemBasketsOf } from '../../production/flow-now' // owr-a-f8b (row 26): the baskets that wait for a decision
import { depthMenuItems } from '../../../depth/view/DepthBand'
import { NAMESPACE as DEPTH } from '../../../depth/model'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { healthInputOf, readOf, say } from '../../overview/model'
import { handRowOf, headlineOf, stageStripOf, stagesShown } from '../../overview/where'
import { handDoorOf, stagePicksHeldOf, stagePicksOf, type StagePick } from '../../overview/where' // F-SC-W3: the steps open the stage dialog
import { useSayHand } from '../overview/StageByHandDialog' // F-SC-W3: the door's held words, as on Overview
import { askPresetOf, askStarterOf, asksOf, onItOf } from '../../production/asks'
import { healthWhyOf, nextStepOf, nowStateOf, piecesOf, placeAnchorOf, urgencyOf } from '../../production/now'
import { ShowInThreadDoor } from '../Discuss'
import { LineMenuButton } from '../LineMenu'
import { PartFailed, PartReading, Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { RushButton } from './FlowProduction' // owb-of6 step 1: Rush (L4)
import { FlowNow, useHealthWhyWords } from './FlowNow' // owr-s2-4 step 4 (O11, M-3); owr-a-f8a: the why words
import { useBasketsCome } from './baskets-come'
import { useFlowWords } from '../../flow-words' // owr-s2-4 step 4

/**
 * F-PT-102 / F-PT-103 (order PRODUCTION tab, 10-design §3; S5 §3; 18-lead-settles L3, L5, L7) — "Production now", the tab's top
 * answer: where the order is (the stage, Overview's own strip and words), how many of its pieces passed each step, whether it keeps
 * the promise and why (the stored health word — the band's — and one sentence that agrees with it), the one door to what holds it, the
 * urgency, who is on it and "Ask for an update" (the production lane's note dialog, a ready ask). Office only: the customer never reads
 * an ask. Read-only reads it all and has no button (no Ask door); a door the reader may not use is not drawn (L9).
 */
export function NowSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-4 step 4
  const d = useT(DEPTH)
  const locale = useLocale()
  const search = useSearchParams()?.toString() ?? ''
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  const state = model.production ?? null
  const read = readOf(state)
  const headline = read?.headline ?? null
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const stateNow = nowStateOf(order, headline)
  const people = model.people ?? null
  const mayAsk = !!people?.mayNote && stateNow !== 'after'
  const ask = () => actions?.people?.onAsk?.(askPresetOf(t, askStarterOf({ number: order.number, promise: headline?.promise.date ?? order.promiseDate }, day)))

  // ---- the ⋯: the mark (production.brand.manage — hidden without it, not offered while the dates already say it), Assign
  // supervisor…, Set priority… (the depth's own dialog, held by the order's state with its words). The stage set by hand: its row and
  // door live on Overview (the stage block's link); F-SC-W3: the stage bar's steps open the same dialog. ----
  const health = model.health ?? null
  const view = health?.orders[0]?.read.value ?? null
  const mark = stateNow === 'kept' ? markActsOf(view, !!health?.can) : { mark: null, remove: false }
  const busy = health?.busy ? t('held.busy') : undefined
  const readyWait = readyHeld(order, model.can)
  const items: MenuItemDef[] = [
    ...(mark.mark ? [{ id: 'mark', label: t(mark.mark === 'change' ? 'productionTab.now.changeMark' : 'productionTab.now.markAtRisk'), disabled: !!busy, description: busy, onSelect: () => actions?.health?.onDialog?.(order.id) }] : []),
    ...(mark.remove ? [{ id: 'unmark', label: t('productionTab.now.removeMark'), disabled: !!busy, description: busy, onSelect: () => actions?.health?.onClear?.(order.id) }] : []),
    ...(people?.mayAssign && stateNow !== 'after' ? [{ id: 'assign', label: t('menu.assignSupervisor'), onSelect: () => actions?.people?.onAssign?.() }] : []),
    ...depthMenuItems(order, model.depth, actions?.depth, d).filter((item) => item.id === 'depth-priority'),
    ...(model.flow && order.status === 'IN_PRODUCTION' && model.can.manage ? [{ id: 'ready', label: t('action.ready'), disabled: !!readyWait, description: readyWait ? t(readyWait.key, readyWait.params) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'ready' }) }] : []),
  ]
  const more = items.length > 0 ? <LineMenuButton label={t('productionTab.more', { section: t('productionTab.now.title') })} items={items} /> : null
  // owb-of6 step 1 (L4; design § 5k "Rush"): today's priority dialog opened on URGENT — drawn only where Set priority… may act (the
  // depth's own rule: orders.manage, the order not final); never for the designer or a reader.
  // owr-a-f8a (row 28; prototype rec.js:424 prodRush, :445; the lead's pick 1): a toggle on that lever — on while the order's priority is
  // URGENT (the depth's read, as Set priority… reads it); off → the dialog on URGENT (its reason), on → ONE press back to Normal.
  const priorityItem = depthMenuItems(order, model.depth, actions?.depth, d).find((item) => item.id === 'depth-priority')
  const rushOn = model.depth?.depth.value?.priority.level === 'URGENT'
  const rush = priorityItem && !priorityItem.disabled && stateNow !== 'after' ? <RushButton key="rush" on={rushOn} held={model.depth?.busy ? t('held.busy') : null} onRush={() => (rushOn ? actions?.depth?.onPriorityLevel?.('NORMAL') : actions?.depth?.onDialog?.({ kind: 'priority', level: 'URGENT', reason: '' }))} /> : null

  // owr-s2-4 step 4 (O11, M-3; prototype rec.js productionTab "Production now"): on the real page the design's body — ONE sentence + the
  // health word, the department tiles, "Passed:", "On it:" — and "Ask for an update" as a plain button in the head (one ask at a time).
  // owr-a-f8a (row 27; prototype rec.js:419-423 upAskOf / prodAsk, :445): ONE open ask at a time — the newest open office ask of the
  // order's issues (production/asks asksOf, the read the page holds) is the blue flag "Update asked · 28/11 14:05" with the design's hint
  // (for every office reader); else "Ask for an update" asks in ONE press (the band's onAskNow, the design's words in the page's
  // language). While the asks are read no door is drawn (never a second ask over one not read yet); a failed read keeps the door. The
  // note dialog (a text of one's own) stays in the band's ⋯ and on Overview's People card.
  const asksRead = model.asks ?? null
  const openAsk = asksRead?.value ? asksOf(asksRead.value.issues).open : null
  const asksReading = !!asksRead && !asksRead.value && !asksRead.problem
  const askFlag = model.flow && openAsk && stateNow !== 'after' ? (
    <Tag key="asked" tone="info" title={f('owr.now.askedHint')}>
      <MessageSquare size={12} aria-hidden /> {f('owr.now.asked', { at: formatDayTime(openAsk.at, { locale }) })}
    </Tag>
  ) : null
  const askButton = model.flow && mayAsk && asksReading ? (
    // Its place, so the doors beside it stay where they are.
    <Place key="ask">
      <Button size="sm" variant="secondary" tabIndex={-1}>
        <MessageSquare size={14} aria-hidden /> {f('owr.now.ask')}
      </Button>
    </Place>
  ) : model.flow && mayAsk && !openAsk ? (
    <Button key="ask" size="sm" variant="secondary" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions?.people?.onAskNow?.(f('owr.now.askText'))}>
      <MessageSquare size={14} aria-hidden /> {f('owr.now.ask')}
    </Button>
  ) : null
  // ---- owr-a-f8b (row 26; prototype rec.js:442-443, :445): ONE next door, first in the head — the band's own act by its rule (bandStepOf):
  // "Print and start the work…" (Confirmed) through the page's windows (S2's F3a WaitActsContext, OrderRecordView mounts them); else the
  // first basket with an open problem: "Open the problem" (PRIMARY), its basket window; else "Ship…" (Ready to ship). Print and Ship are
  // plain: the band shows the same act filled (P's comment, rec.js:442). No page windows here (a design case): no Print / Ship door. ----
  const waitActs = useContext(WaitActsContext)
  const openBasket = useContext(BasketWindowContext)
  const band = model.flow ? bandStepOf(order, model.can, readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold }), model.flow.legs ?? null) : null
  const bandHeld = band?.held ? t(band.held.key, band.held.params?.date ? { ...band.held.params, date: formatDate(dayInstant(String(band.held.params.date)), { locale }) } : band.held.params) : model.busy ? t('held.busy') : null
  const firstProblem = problemBasketsOf(model.flow?.baskets ?? null).find((entry) => !!entry.card.code)?.card ?? null
  const door =
    band && waitActs && band.kind === 'printStart' ? (
      <Button key="door" size="sm" variant="secondary" heldReason={bandHeld} onClick={() => waitActs.onAct('printStart')}>
        <Printer size={14} aria-hidden /> {f('act.printStart')}
      </Button>
    ) : firstProblem ? (
      <Button key="door" size="sm" variant="primary" onClick={() => openBasket(firstProblem.bundleId)}>
        <AlertTriangle size={14} aria-hidden /> {f('owr.now.openProblem')}
      </Button>
    ) : band && waitActs && band.kind === 'ship' ? (
      <Button key="door" size="sm" variant="secondary" heldReason={bandHeld} onClick={() => waitActs.onAct('ship')}>
        <Truck size={14} aria-hidden /> {f('act.ship')}
      </Button>
    ) : null
  // ---- end owr-a-f8b row 26
  const comes = useBasketsCome(model.flow)
  const reading = !state || state.status === 'loading'
  let body
  if (state?.status === 'failed') body = <PartFailed part={t('productionTab.now.title')} problem={state.problem} onRetry={() => actions?.onRetryProduction?.()} />
  else if (model.flow) body = <FlowNow order={order} model={model} actions={actions} reading={reading} comes={comes} /> // FR-10 (R2 #10): + actions (the baskets' Try again)
  else if (reading) body = <PartReading rows={3} height={28} />
  else {
    body = (
      <div className="fw-pt-now">
        <StageBlock order={order} model={model} actions={actions} recordHref={recordHref} search={search} day={day} />
        {stateNow === 'kept' ? <HealthBlock order={order} model={model} recordHref={recordHref} search={search} day={day} onAsk={mayAsk ? ask : null} /> : stateNow === 'notKept' ? <div className="fw-pt-now-blk fw-pt-now-health"><Quiet>{t('productionTab.now.notKept')}</Quiet></div> : null}
        {stateNow !== 'after' ? <PeopleBlock order={order} model={model} actions={actions} onAsk={mayAsk ? ask : null} /> : null}
      </div>
    )
  }
  return (
    <Section id="now" {...sectionMarkOf(model.flow, 'now')} title={t('productionTab.now.title')} asOf={model.flow ? null /* owr-s2-16: the design's head has no "Counts as of" */ : (read?.asOf ?? null)} buttons={[...(door ? [door] : []), ...(askFlag ? [askFlag] : []), ...(askButton ? [askButton] : []), ...(rush ? [rush] : [])]} more={more} info={<p>{t('productionTab.now.infoBody')}</p>}>
      {body}
      {health?.dialog ? <RaiseDialog model={health} actions={actions?.health} /> : null}
    </Section>
  )
}

/**
 * Where it is: the stage (→ next · since), set by hand (its row lives on Overview), the five stages, the pieces per step. F-SC-W3 (stage
 * control B): with the right and the door not held each stage but the one the customer reads is a button into the SAME stage dialog as
 * Overview's (the floor's own step while a hand stage stands: Clear…); held: no button, one quiet line says why (the door's words).
 */
function StageBlock({ order, model, actions, recordHref, search, day }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; recordHref: string; search: string; day: (value: string) => string }) {
  const t = useT('orders')
  const w = useProductionWords()
  const locale = useLocale()
  const read = readOf(model.production)
  const headline = read?.headline ?? null
  const words = headlineOf(order, headline)
  const strip = stageStripOf(order, headline, read?.dates ?? null)
  const hand = handRowOf(order, headline, model.today)
  const stage = headline?.stage ?? null
  const pieces = piecesOf(order, read?.lines)
  // ---- F-SC-W3: the steps of the bar — Overview's own rules (handDoorOf, stagePicksOf), the page's one dialog slot ----
  const sayHand = useSayHand()
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  const door = model.stageHand ? handDoorOf(order, headline, model.stageHand.can, readOnly, model.busy) : null
  const picks = stagePicksOf(headline, door)
  // pt-sc-fx1: the floor's own step named as Overview's (its stage first, never the Clear… door's name).
  const pickLabel = (pick: StagePick) => t(pick.kind === 'clear' ? 'where.manual.stepFloorAria' : 'where.manual.stepAria', { number: order.number, stage: w.t(`parts.stage.${pick.stage}`) })
  const stepPicks = picks?.map((pick) => ({ stage: pick.stage, label: pickLabel(pick), open: () => actions?.onDialog?.(pick.dialog) })) ?? null
  const held = picks ? null : sayHand(stagePicksHeldOf(door))
  // ---- end F-SC-W3
  // The headline's own words otherwise (Overview's sentence: the status, its days, the stage word).
  const dated = (key: string, params?: Readonly<Record<string, string | number>>) => t(key, Object.fromEntries(Object.entries(params ?? {}).map(([name, value]) => [name, typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? formatDate(value, { locale }) : value])))
  const sentence = [words.status ? dated(words.status.key, words.status.params) : null, words.stage ? w.t(`parts.stage.${words.stage}`) : null].filter(Boolean).join(' · ')
  return (
    <div className="fw-pt-now-blk">
      <span className="fw-pt-label">{t('productionTab.now.stageLabel')}</span>
      {words.state === 'CURRENT' && stage ? (
        <p className="fw-pt-stage">
          {w.t(`parts.stage.${stage.code}`)}
          {stage.next ? <small>→ {t('productionTab.now.next', { stage: w.t(`parts.stage.${stage.next.code}`) })}</small> : null}
          {stage.since ? <small>· {t('productionTab.now.since', { date: day(stage.since) })}</small> : null}
        </p>
      ) : (
        <p className="fw-pt-stage">{sentence}</p>
      )}
      {hand ? (
        <p className="fw-pt-hint">
          <Tag tone={hand.tone}>{t('where.manual.tag')}</Tag> {t('productionTab.now.byHand')} ·{' '}
          <TabLink className="fw-pt-link" href={tabHref(recordHref, 'overview', search)}>
            {t('productionTab.now.byHandLink')}
          </TabLink>
        </p>
      ) : null}
      {stagesShown(words.state) ? <StageBar strip={strip} label={t('productionTab.now.stageLabel')} note={hand ? t(hand.stripNote.key) : strip.note ?? null} picks={stepPicks} held={held} /> : null}
      {pieces ? (
        <>
          <span className="fw-pt-label">
            {t('productionTab.now.piecesLabel')} · {t('productionTab.now.of', { of: pieces.of })}
          </span>
          <div className="fw-pt-counts">
            {pieces.steps.map((entry) => (
              <div key={entry.step} className="fw-pt-count">
                <span className="fw-pt-label">{t(`productionTab.now.step.${entry.step}`)}</span>
                {entry.value === null ? (
                  <b title={w.t('parts.pieces.notCounted')} aria-label={`${t(`productionTab.now.step.${entry.step}`)}: ${w.t('parts.pieces.notCounted')}`}>
                    —
                  </b>
                ) : (
                  <>
                    <b>{entry.value}</b>
                    {/* fx5 #4: each count with its share of the order's pieces, as the picture. */}
                    <ProgressBar value={pieces.of > 0 ? Math.min(100, Math.round((entry.value / pieces.of) * 100)) : null} ariaLabel={`${t(`productionTab.now.step.${entry.step}`)}: ${t('productionTab.now.countOf', { count: entry.value, of: pieces.of })}`} height={4} />
                  </>
                )}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}

/** Is it OK: the stored word, the waiting pill, ONE sentence of why, the mark while it stands, ONE next-step door; the urgency. */
function HealthBlock({ order, model, recordHref, search, day, onAsk }: { order: Order; model: OrderRecordModel; recordHref: string; search: string; day: (value: string) => string; onAsk: (() => void) | null }) {
  const t = useT('orders')
  const w = useProductionWords()
  const locale = useLocale()
  const read = readOf(model.production)
  const headline = read?.headline ?? null
  const health = headline?.health ?? null
  const why = healthWhyOf({ order, headline, dates: read?.dates ?? null, lines: read?.lines ?? null })
  const next = nextStepOf(headline)
  const urgency = urgencyOf(headline, read?.work ?? null)
  const raise = health?.raise ?? null
  const supervisor = read?.people?.supervisor?.name ?? null
  const problem = model.health?.problem && !model.health.dialog ? model.health.problem : null
  const whyWords = useHealthWhyWords() // owr-a-f8a: the ONE why builder, shared with the design face (FlowNow)
  const place = next?.kind === 'blocker' ? placeAnchorOf(next.place) : null
  return (
    <div className="fw-pt-now-blk fw-pt-now-health">
      <span className="fw-pt-label">{t('productionTab.now.healthLabel')}</span>
      <span className="fw-pt-inline">
        {/* owr-a-f8d (P rec.js:411 healthOf): "Late", no days — as FlowNow and the band */}
        <HealthPill face="office" {...healthInputOf(order, headline, read?.dates ?? null)} daysLate={null} explain={false} />
        {headline?.waiting ? <WaitingOnPill face="office" who={headline.waiting.on} since={headline.waiting.since} /> : null}
      </span>
      {why ? <p className="fw-pt-why">{whyWords(why)}</p> : null}
      {raise ? (
        <div className="fw-pt-mark">
          {raise.note ? (
            <span className="fw-pt-inline">
              <Lock size={12} aria-hidden /> {w.t('parts.health.officeOnly')} — {raise.note}
            </span>
          ) : null}
          <span>{t('productionTab.now.markLapses', { date: day(raise.until) })}</span>
        </div>
      ) : null}
      {problem ? <Banner tone="danger" title={w.t(problem.key, problem.params)} /> : null}
      {next?.kind === 'blocker' && place ? (
        <p className="fw-pt-hint">
          <span>{t('productionTab.now.nextDoor', { words: say(next.words, locale) })}</span>
          {place.tab === 'production' ? (
            <a className="fw-pt-link" href={`#${place.anchor}`}>
              {t(`productionTab.now.nextPlace.${place.anchor}`)}
            </a>
          ) : (
            <TabLink className="fw-pt-link" href={`${tabHref(recordHref, 'changes', search)}${place.anchor ? `#${place.anchor}` : ''}` /* F-OC-104: Changes › Waiting */}>
              {t('productionTab.now.nextPlace.changes')}
            </TabLink>
          )}
        </p>
      ) : next?.kind === 'ask' && onAsk ? (
        <p className="fw-pt-hint">
          <button type="button" className="fw-pt-link" onClick={onAsk}>
            {supervisor ? t('productionTab.now.nextAsk', { name: supervisor }) : t('productionTab.now.nextAskNobody')}
          </button>
        </p>
      ) : null}
      {urgency && (urgency.customer || urgency.rush || urgency.priority) ? (
        <span className="fw-pt-inline" aria-label={t('productionTab.now.urgencyLabel')}>
          {urgency.customer ? (
            <Tag tone="warning">
              <AlertTriangle size={12} aria-hidden /> {t('productionTab.now.urgentCustomer')}
            </Tag>
          ) : null}
          {urgency.rush ? <Tag tone="neutral">{t('productionTab.now.rush')}</Tag> : null}
          {urgency.priority ? <Tag tone="neutral">{t('productionTab.now.priority', { words: say(urgency.priority, locale) })}</Tag> : null}
        </span>
      ) : null}
    </div>
  )
}

/** Who is on it, Ask for an update (a ready ask; office only), the asks line from the order's issues. */
function PeopleBlock({ order, model, actions, onAsk }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; onAsk: (() => void) | null }) {
  const t = useT('orders')
  const locale = useLocale()
  const read = readOf(model.production)
  const onIt = onItOf(read?.people ?? null)
  const asks = model.asks ?? null
  const view = asks?.value ? asksOf(asks.value.issues) : null
  const at = (value: string) => formatDateTime(value, { locale })
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const supervisor = onIt.kind === 'supervisor' ? onIt.name : null
  return (
    <div className="fw-pt-now-blk fw-pt-now-people">
      <span className="fw-pt-label">{t('productionTab.now.peopleLabel')}</span>
      <div className="fw-pt-prow">
        <div className="fw-pt-person">
          <User size={18} aria-hidden />
          {onIt.kind === 'supervisor' ? (
            <div>
              <b>{onIt.name}</b>
              <span>
                {t(onIt.me ? 'productionTab.now.supervisorMe' : 'productionTab.now.supervisor')}
                {onIt.backup ? ` · ${t('productionTab.now.backup', { name: onIt.backup })}` : ''}
              </span>
            </div>
          ) : onIt.kind === 'nobody' ? (
            <div>
              <b>{t('productionTab.now.nobody')}</b>
            </div>
          ) : (
            <div>
              <span>{t('overview.people.held')}</span>
            </div>
          )}
        </div>
        {onAsk ? (
          <Button size="sm" variant="primary" onClick={onAsk}>
            <Send size={14} aria-hidden /> {t('productionTab.ask.button')}
          </Button>
        ) : null}
      </div>
      {onIt.kind === 'nobody' && onAsk ? (
        <p className="fw-pt-hint">
          <span>{t('productionTab.ask.noSupervisor')}</span>
          {model.people?.mayAssign ? (
            <button type="button" className="fw-pt-link" onClick={() => actions?.people?.onAssign?.()}>
              {t('menu.assignSupervisor')}
            </button>
          ) : null}
        </p>
      ) : null}
      {asks && !asks.value && !asks.problem ? <PartReading rows={1} height={16} /> : null}
      {asks?.problem ? <PartFailed part={t('productionTab.partAsks')} problem={asks.problem} onRetry={() => actions?.onRetryAsks?.()} /> : null}
      {view ? (
        <div className="fw-pt-now-blk">
          {view.open ? (
            <p className="fw-pt-line">
              <Hourglass size={14} aria-hidden />
              <span>
                {[
                  view.open.by ? t('productionTab.now.askedBy', { by: view.open.by, at: at(view.open.at) }) : t('productionTab.now.asked', { at: at(view.open.at) }),
                  view.open.workOrder ? t('productionTab.now.about', { number: view.open.workOrder }) : null,
                  view.open.escalated ? say(view.open.escalated, locale) : supervisor ? t('productionTab.now.answersBy', { name: supervisor, due: day(view.open.due) }) : t('productionTab.now.answerBy', { due: day(view.open.due) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {view.open.messageId ? <ShowInThreadDoor order={order} at={view.open.at} messageId={view.open.messageId} /> : null}
            </p>
          ) : null}
          {view.latest ? (
            <p className="fw-pt-line">
              <MessageSquare size={14} aria-hidden />
              <span>
                {view.latest.by ? t('productionTab.now.latest', { by: view.latest.by, at: at(view.latest.at) }) : view.latest.text ? t('productionTab.now.latestNoName', { at: at(view.latest.at) }) : t('productionTab.now.answered', { at: at(view.latest.at) })}
                {view.latest.text ? (
                  <>
                    {' · '}
                    <q>{view.latest.text}</q>
                  </>
                ) : null}
              </span>
              {view.latest.messageId ? <ShowInThreadDoor order={order} at={view.latest.at} messageId={view.latest.messageId} /> : null}
              {/* L8 (C1, B-PT-010b): one reply answered the asks of other orders on the same note — those the reader may open, named. */}
              {view.latest.answeredFor ? (
                <span className="fw-pt-sub">
                  {view.latest.answeredFor.orders.length > 0
                    ? view.latest.answeredFor.more > 0
                      ? t('productionTab.now.answeredForMore', { orders: view.latest.answeredFor.orders.join(', '), count: view.latest.answeredFor.more })
                      : t('productionTab.now.answeredFor', { orders: view.latest.answeredFor.orders.join(', ') })
                    : t('productionTab.now.answeredForCount', { count: view.latest.answeredFor.more })}
                </span>
              ) : null}
            </p>
          ) : null}
          {!view.open && !view.latest ? <Quiet>{t('productionTab.now.none')}</Quiet> : null}
          {view.waiting > 0 ? (
            <p className="fw-pt-line">
              <span>{t('productionTab.now.questions', { count: view.waiting })}</span>
              <a className="fw-pt-link" href="#holds">
                {t('productionTab.now.nextPlace.holds')}
              </a>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * fx5 #4: the five stages as the picture's ONE horizontal segmented bar (done · now · to come), the same steps as Overview's strip
 * (lib/production stageSteps) — never a tall vertical list beside two short columns. Nothing reached yet or a stopped order: no bar
 * (the stage line above says it); blocked: the mark beside it. F-SC-W3: a step that may be picked wraps its content in a real <button>
 * (its name says what it does; 44 px to tap), the rest stay words; held, one quiet line says why. pt-sc-fx3 (stage walk #2): at rest a
 * small pencil after its word says it can be picked — the same cue as Overview's strip.
 */
function StageBar({ strip, label, note, picks, held }: { strip: StageStripInput; label: string; note: string | null; picks: readonly { readonly stage: PlainStage; readonly label: string; readonly open: () => void }[] | null; held: string | null }) {
  const w = useProductionWords()
  const steps = stageSteps(strip)
  if (steps.length === 0 || steps.every((step) => step.state === 'todo')) return null
  return (
    <div className="fw-pt-segbar">
      <ol className="fw-pt-segs" aria-label={label}>
        {steps.map((step) => {
          const pick = picks?.find((entry) => entry.stage === step.id) ?? null
          return (
            <li key={step.id} className={`fw-pt-seg is-${step.state}`} aria-current={step.state === 'current' ? 'step' : undefined}>
              {pick ? (
                <button type="button" className="fw-pt-seg-go" aria-label={pick.label} onClick={pick.open}>
                  <span className="fw-pt-seg-bar" aria-hidden />
                  <span>
                    {w.say(step.label)}
                    <Pencil size={12} aria-hidden className="fw-pt-seg-mark" />
                  </span>
                </button>
              ) : (
                <>
                  <span className="fw-pt-seg-bar" aria-hidden />
                  <span>{w.say(step.label)}</span>
                </>
              )}
            </li>
          )
        })}
      </ol>
      {held ? <span className="fw-pt-sub">{held}</span> : null}
      {strip.blocked ? (
        <span className="fw-pt-inline">
          <Tag tone="warning">{w.t('parts.stage.blocked')}</Tag>
          {strip.blocked.why ? <span className="fw-pt-sub">{strip.blocked.why}</span> : null}
        </span>
      ) : null}
      {note ? <span className="fw-pt-sub">{note}</span> : null}
    </div>
  )
}
