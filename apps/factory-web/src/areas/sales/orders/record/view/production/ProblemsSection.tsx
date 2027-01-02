'use client'

import Link from 'next/link'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { AlertTriangle, Check, Lock, Pause, Reply, Route, ShieldCheck } from 'lucide-react'
import { Button, Skeleton, Tag, ToolbarButton } from '@nexus/ui/primitives'
import { formatDate, formatDateTime, formatDayTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { recordAddress } from '../../../../../../lib/records/record-links'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../../../../../shell/nav/office-nav'
import { newNcrAddress } from '../../../../../quality/_shared/model'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import type { Order } from '../../../api'
import { dayInstant, readOnlyOnPage } from '../../../model'
import { orderWaitingOf, readOf, say } from '../../overview/model'
import { stripDoorsOf, whereStripsOf, type StripDoorsInput } from '../../overview/where'
import { finalChecksOf, ncrsOf, qualityVerdictOf, waitingAnswersOf } from '../../production/problems'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { DiscussDoor, ShowInThreadDoor } from '../Discuss'
import { CREDIT_NS, StripRow } from '../overview/StripRow'
import { GateRows } from '../../links/view/OrderLinks' // F-SC-W4: the compliance gates that stop the order, the notice's own rows
import { gatesOf } from '../../links/model' // F-SC-W4
import { PartFailed, PartReading, Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { isFinal } from '../../../model' // owb-of6
import { RestrictDoor } from '../overview/FlowParts' // owr-s2-16: Restrict in the head (design rec.js:461)
import { holdHeadOf, holdOrderMoveOf } from '../../overview/where' // owr-s2-16 (M-46): Put on hold… — the ONE Hold dialog on the domain's plan
import { FloorAnswerWindow, FloorAskRows } from './FloorAsks' // owr-s2-9w G1: the floor's asks, Ask the customer, the answer window
import { useFlowWords } from '../../flow-words' // owr-s2-9w G1
// ---- owr-a-f8b (row 30, W16 part 2): the floor's basket problems ("Solved"), the steps set by hand, the quality count of the baskets
import { problemBasketsOf, qualityOf } from '../../production/flow-now'
import { useProblemWords } from './FlowProduction'
import { basketNameOf } from '../../../../../../lib/production/basket-name'
import { firstNameOf } from '../../../../../../lib/record-thread/helpers/model' // P's `personOf(by).short`: the first name
import { Place } from '../../../../../../lib/stand-still/Place'
// ---- end owr-a-f8b

const NCR_NS = 'ncr'

/**
 * F-PT-301 / F-PT-302 (order PRODUCTION tab, 10-design §6; plan D2 / L9) — "Problems & holds" (#holds): one line of answer ("1 thing
 * stops this order · 2 questions wait for an answer · Final check passed"), then
 *   What stops it    the SAME strips and doors as Overview's "Where it is now" (StripRow, whereStripsOf, stripDoorsOf — a hold door the
 *                    reader may not use is not drawn, on both tabs); F-SC-W4: then each compliance gate refusal still blocking the
 *                    order (GateRows — the page notice's own title, sentence and "Open in Compliance", only with its right), counted
 *                    in the answer line; the office's hold notes under them (office only)
 *   Needs an answer  the order's open issues from the ONE issues list (orders.view — B31): what kind, who asked, the excerpt, the due
 *                    day and "late", how far it escalated, who answers; Reply in the thread (a customer's report) / Open the note
 *   Quality          the final checks, the verdict first, each its own inspection (B28) with its defects; the NCRs with severity,
 *                    stage and title — withheld in one line of words without the quality rights
 * owr-s2-9w G1 (walk 88; prototype rec.js:463): Needs an answer starts with the floor's open asks of this order (FloorAsks.tsx) — "Ask
 *                    the customer", then "Give the answer to the floor…" (its window); counted in the answer line ("1 question from the
 *                    floor waits.") as the design's `F.fasks`
 * A failed read says so with its own Try again (B27); the rest of the tab still draws.
 */
export function ProblemsSection(props: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  return (
    <WithMessages namespaces={[...CREDIT_NS, NCR_NS]}>
      <Problems {...props} />
    </WithMessages>
  )
}

function Problems({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const n = useT(NCR_NS)
  const f = useFlowWords() // owr-s2-9w G1
  const locale = useLocale()
  const frame = useRecordFrame()
  const state = model.production ?? null
  const read = readOf(state)
  const approval = model.depth?.approval?.value ?? null
  const waiting = orderWaitingOf(order, model, locale)
  const { strips, holds } = whereStripsOf(order, read, approval, waiting)
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  const input: StripDoorsInput = { prefix: model.prefix, order, can: model.can, readOnly, busy: model.busy, approval, depthCan: model.depth?.can ?? null, work: read?.work?.workOrders ?? [], acts: model.workOrderActs?.can ?? null, credit: model.credit ?? null }
  const doors = strips.map((strip) => ({ strip, doors: stripDoorsOf(strip, input) }))
  const gates = gatesOf(model.links).length // F-SC-W4: each refusal is one more thing that stops the order
  // owr-a-f8b (row 30; P rec.js:458 `stops = hold + F.probs.length`): each basket with an open problem from the floor stops it too.
  const problemWords = useProblemWords()
  const problems = problemBasketsOf(model.flow?.baskets ?? null)
  const hands = (model.flow?.baskets ?? []).flatMap((entry) => (entry.card.hand ? [{ card: entry.card, hand: entry.card.hand }] : [])) // P rec.js:458 `hands`
  const quality = qualityOf(model.flow?.baskets ?? null) // P rec.js:458 `qc` of `n`
  const solve = model.flow?.solve ?? null
  const orderStops = strips.length + gates // the strips and the gates: the rows of the list above the basket problems
  const stops = strips.length + gates + problems.length
  const notes = read?.headline?.holdNotes ?? null
  const asks = model.asks ?? null
  const answers = asks?.value ? waitingAnswersOf(asks.value.issues, model.today) : null
  // owr-s2-9w G1: the floor's open asks of this order (the page's floor-asks read; null: not read here).
  const floor = model.floorAsks ?? null
  const floorCount = floor?.asks.value?.length ?? 0
  const withheld = new Set(read?.withheld ?? [])
  const finals = finalChecksOf(read?.quality?.final)
  const verdict = qualityVerdictOf(finals)
  const ncrs = ncrsOf(read?.quality?.ncrs)
  const day = (value: string) => formatDate(dayInstant(value), { locale })
  const now = Date.now()
  // F-PT-302: Raise a nonconformance… — Quality's own New NCR, from the newest final check (its right; hidden without it, L9).
  const raiseFrom = !readOnly && model.can.raiseNcr ? (finals ?? []).find((check) => check.inspectionId)?.inspectionId ?? null : null
  // fx5 (L7): Discuss only for who may write in the order's thread (threads.post) — Read-only gets no door that leads nowhere.
  const mayDiscuss = model.people?.mayNote !== false
  const ncrHref = (id: string, number: string) => `${model.prefix}${recordAddress({ type: 'Nonconformance', id, label: number, companyId: order.companyId }, OFFICE_PAGES)}`

  // Before the production read nobody knows what stops the order: never "Nothing stops this order." for a moment; when it failed, the part says so.
  const unread = state?.status === 'failed' ? null : <Skeleton width={280} height={18} />
  const answer = !read ? unread : [
    stops > 0 ? t('productionTab.problems.stops', { count: stops }) : t('productionTab.problems.stopsNothing'),
    floorCount > 0 ? f('owr.floorAsk.waits', { count: floorCount }) : null, // owr-s2-9w G1 (prototype rec.js:461)
    answers ? (answers.length > 0 ? t('productionTab.now.questions', { count: answers.length }) : floorCount > 0 ? null : t('productionTab.problems.noQuestions')) : null,
    verdict ? t(`productionTab.problems.final.${verdict}`) : finals ? t('productionTab.problems.final.none') : null,
  ]
    .filter(Boolean)
    .join(' · ')

  // ---- owr-s2-16 (look round 2 S2-14, M-46; prototype rec.js:459-462): the design's face on the real page — ONE answer in sentences
  // ("Nothing stops this order. No question waits for an answer." + the final check), the head "Put on hold…" (the ONE Hold dialog on the
  // domain's plan, for who may hold) and "Restrict"; the body lists rows only (no empty sub-parts, no foot row). ----
  const flow = !!model.flow
  const questions = answers?.length ?? 0
  // owr-a-f8b (W16 part 2; P rec.js:460): the answer ends "Quality check: 2 of 3 passed." — the baskets whose route has a quality step (S5's
  // card `qualityDone`); none: no quality words. The final checks themselves stay in the body (Quality, below).
  const flowAnswer = !read ? unread : (
    <>
      <b>{stops > 0 ? f('owr.holds.stops', { count: stops }) : f('owr.holds.nothing')}</b> {floorCount > 0 ? f('owr.floorAsk.waits', { count: floorCount }) : questions > 0 ? f('owr.holds.questions', { count: questions }) : f('owr.holds.noQuestion')}
      {quality ? ` ${f('owr.holds.quality', { done: quality.done, n: quality.of })}` : ''}
      {quality?.skipped ? ` ${quality.skipped.by.length > 0 ? f('owr.holds.skippedBy', { count: quality.skipped.count, name: quality.skipped.by.join(', ') }) : f('owr.holds.skipped', { count: quality.skipped.count })}` : ''}
    </>
  )
  // owr-s2-27 (look round 3 M-46): only for who holds work, and only while it can hold something (holdHeadOf) — never a pale door.
  const holdMove = flow ? holdHeadOf(holdOrderMoveOf(order, read ? (read.work ?? null) : undefined, model.workOrderActs?.can ?? null), model.can.holdWork) : null
  const holdHeld = holdMove?.held ? ('key' in holdMove.held ? t(holdMove.held.key, holdMove.held.params) : say(holdMove.held, locale)) : model.busy ? t('held.busy') : null
  const holdDoor = holdMove && !readOnly ? (
    <Button key="hold" size="sm" variant="secondary" heldReason={holdHeld} onClick={() => (holdMove.hold ? actions?.workOrderActs?.onHoldOrder?.({ number: order.number, plan: holdMove.hold.plan, units: holdMove.hold.units }) : undefined)}>
      <Pause size={14} aria-hidden /> {f('owr.holds.put')}
    </Button>
  ) : flow && !holdMove && !model.workOrderActs && model.can.holdWork && !readOnly && holdOrderMoveOf(order, undefined, null) ? (
    // Who may hold what is not here yet: its place.
    <Place key="hold">
      <Button size="sm" variant="secondary" tabIndex={-1}>
        <Pause size={14} aria-hidden /> {f('owr.holds.put')}
      </Button>
    </Place>
  ) : null
  const restrictDoor = model.flow && model.flow.restrict.may && !readOnly && !isFinal(order) ? <RestrictDoor key="restrict" short restricted={model.flow.restrict.now !== null} busy={model.flow.restrict.busy} onRestrict={actions?.flow?.onRestrict} /> : null
  const hasQuality = (finals?.length ?? 0) > 0 || (ncrs?.length ?? 0) > 0 || !!raiseFrom
  // ---- end owr-s2-16

  let body
  if (!state || state.status === 'loading') body = <PartReading rows={2} height={34} />
  else if (state.status === 'failed') body = <PartFailed part={t('productionTab.problems.title')} problem={state.problem} onRetry={() => actions?.onRetryProduction?.()} />
  else
    body = (
      <div className="fw-pt-ph">
        <div className="fw-pt-now-blk">
          {!flow || stops > 0 ? <h3 className="fw-pt-h3">{t('productionTab.problems.stopsTitle')}</h3> : null}
          {!flow && stops === 0 && holds === 'read' ? <Quiet>{t('productionTab.problems.stopsNothing')}</Quiet> : null}
          {orderStops > 0 || holds !== 'read' ? (
            <ul className="fw-so-strips" aria-label={t('productionTab.problems.stopsTitle')}>
              {doors.map(({ strip, doors: shown }) => (
                <StripRow key={strip.key} strip={strip} doors={shown} order={order} model={model} actions={actions} now={now} />
              ))}
              <GateRows model={model.links} prefix={model.prefix} />
            </ul>
          ) : null}
          {/* owr-a-f8b (row 30; prototype rec.js:462): each basket with an open problem — "B-0405 Machine problem" (its name in bold mono, P's
              `<b class="mono nw">`) and "Solved" for who answers the floor's calls (production.calls.answer, the API's right; the basket
              window's own "Problem solved"). Production now's "Open the problem" and the Baskets row open its window. */}
          {problems.length > 0 ? (
            <ul className="fw-pt-units">
              {problems.map(({ card, problem }) => (
                <li key={card.bundleId} className="fw-pt-qrow">
                  <span className="fw-pt-qrow-b">
                    <span className="fw-pt-inline">
                      <AlertTriangle size={14} aria-hidden /> <b className="fw-pt-basket">{card.code ? basketNameOf(card.code) : (card.label ?? '—')}</b> {problemWords(problem.typeCode)}
                    </span>
                  </span>
                  {solve?.may ? (
                    <Button size="sm" variant="secondary" heldReason={solve.busy ? t('held.busy') : null} onClick={() => actions?.flow?.onSolve?.(problem.callId)}>
                      <Check size={14} aria-hidden /> {f('owr.holds.solved')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {solve?.problem ? <p className="fw-pt-sub" role="alert">{solve.problem === 'solve.failed' ? f('owr.holds.solveFailed') : f(solve.problem) /* gh-s1-words-2 (A13) */}</p> : null}
          {holds === 'reading' ? <PartReading rows={1} height={22} /> : null}
          {holds === 'failed' ? <PartFailed part={t('productionTab.problems.stopsTitle')} problem="problem.read.unavailable" onRetry={() => actions?.onRetryProduction?.()} /> : null}
          {notes && notes.length > 0 ? (
            <ul className="fw-pt-units" aria-label={t('production.quality.notes')}>
              {notes.map((note) => (
                <li key={`${note.workOrderId}-${note.since}`} className="fw-pt-mark" id={`about-ProductionHold-${note.workOrderId}`}>
                  <span className="fw-pt-inline">
                    <Lock size={12} aria-hidden /> <b>{note.number}</b> {note.note}
                    {/* F-SA-266: a hold is discussed in an office note only. */}
                    {mayDiscuss ? <DiscussDoor order={order} part={t('discuss.hold', { number: note.number })} target={{ kind: 'WorkOrder', id: note.workOrderId }} officeOnly align="end" /> : null}
                  </span>
                  <span className="fw-pt-sub">{t('production.quality.officeOnly', { date: formatDate(note.since, { locale }) })}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {(asks || floor) && (!flow || floorCount > 0 || questions > 0) ? <h3 className="fw-pt-h3">{t('productionTab.problems.answersTitle')}</h3> : null}
          {/* owr-s2-9w G1 (walk 88): the floor's asks first (the design's rows), then the order's issues. */}
          {floor && !floor.asks.value && !floor.asks.problem ? <PartReading rows={1} height={22} /> : null}
          {floor?.asks.problem ? <PartFailed part={f('owr.floorAsk.title')} problem={floor.asks.problem} onRetry={() => actions?.floorAsks?.onRetry()} /> : null}
          {floor ? <FloorAskRows model={floor} actions={actions?.floorAsks} /> : null}
          {asks && !asks.value && !asks.problem ? <PartReading rows={1} height={22} /> : null}
          {asks?.problem ? <PartFailed part={t('productionTab.partAsks')} problem={asks.problem} onRetry={() => actions?.onRetryAsks?.()} /> : null}
          {!flow && answers && answers.length === 0 && floorCount === 0 ? <Quiet>{t('productionTab.problems.noQuestions')}</Quiet> : null}
          {answers && answers.length > 0 ? (
            <ul className="fw-pt-moves">
              {answers.map((entry) => (
                <li key={entry.id} className="fw-pt-move" id={`about-ProductionIssue-${entry.id}`} tabIndex={-1}>
                  <span className="fw-pt-inline">
                    <b>{say(entry.kindWords, locale)}</b>
                    {entry.workOrder ? <span className="fw-pt-sub">{t('productionTab.now.about', { number: entry.workOrder })}</span> : null}
                  </span>
                  <span className="fw-pt-sub">{[entry.by ? t('productionTab.now.askedBy', { by: entry.by, at: formatDateTime(entry.at, { locale }) }) : t('productionTab.now.asked', { at: formatDateTime(entry.at, { locale }) }), t('productionTab.now.answerBy', { due: day(entry.due) })].join(' · ')}</span>
                  {entry.late || entry.escalated ? (
                    <span className="fw-pt-inline">
                      {entry.late ? <Tag tone="danger">{t('productionTab.problems.late')}</Tag> : null}
                      {entry.escalated ? <span className="fw-pt-sub">{say(entry.escalated, locale)}</span> : null}
                    </span>
                  ) : null}
                  {entry.excerpt ? (
                    <span className="fw-pt-sub">
                      <q>{entry.excerpt}</q>
                    </span>
                  ) : null}
                  {entry.answers ? <span className="fw-pt-sub">{t(`productionTab.problems.answers.${entry.answers}`)}</span> : null}
                  <span className="fw-pt-move-doors">
                    {/* A customer's report is answered in the thread (a reply); an office ask is opened at its note (office only). */}
                    {entry.source === 'BRAND' && model.people?.mayNote && frame?.compose ? <ToolbarButton icon={<Reply size={14} aria-hidden />} label={t('productionTab.problems.reply')} onClick={() => frame.compose?.({ messageId: entry.messageId, mode: 'reply' })} /> : null}
                    {entry.messageId ? <ShowInThreadDoor order={order} at={entry.at} messageId={entry.messageId} align="end" /> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* owr-a-f8b (row 30; prototype rec.js:464): each basket whose step was set by hand in the office — who (the first name) · when. */}
        {hands.length > 0 ? (
          <ul className="fw-pt-units">
            {hands.map(({ card, hand }) => (
              <li key={card.bundleId} className="fw-pt-qrow">
                <span className="fw-pt-qrow-b">
                  <span className="fw-pt-inline">
                    <Route size={14} aria-hidden /> <b className="fw-pt-basket">{card.code ? basketNameOf(card.code) : (card.label ?? '—')}</b> {f('owr.holds.handRow')}
                  </span>
                </span>
                <span className="fw-pt-sub">{[hand.by ? firstNameOf(hand.by) : null, formatDayTime(hand.at, { locale }).slice(0, 5)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {/* owr-s2-16: Restricted said as a row (its door is the head's Restrict). */}
        {flow && model.flow?.restrict.now ? (
          <p className="fw-pt-inline">
            <Lock size={14} aria-hidden /> {f('owr.holds.restricted')}
          </p>
        ) : null}
        {model.flow?.restrict.problem ? <p className="fw-pt-sub" role="alert">{model.flow.restrict.problem === 'restrict.failed' ? f('floor.failed') : f(model.flow.restrict.problem) /* gh-s1-words-2 (A13) */}</p> : null}
        {!flow || hasQuality ? <div className="fw-pt-now-blk fw-pt-ph-q">
          <h3 className="fw-pt-h3">
            <ShieldCheck size={14} aria-hidden /> {t('productionTab.problems.qualityTitle')}
          </h3>
          {finals === null && ncrs === null && (withheld.has('quality.final') || withheld.has('quality.ncrs')) ? <Quiet>{t('productionTab.problems.qualityWithheld')}</Quiet> : null}
          {finals && finals.length === 0 && (!ncrs || ncrs.length === 0) ? <Quiet>{t('productionTab.problems.noFinal')}</Quiet> : null}
          {finals && finals.length > 0 ? (
            <ul className="fw-pt-units">
              {finals.map((check) => (
                // fx5 #14: one row shape — the check's words at the left, its Discuss door always at the row's end (never wrapped under).
                <li key={check.key} className="fw-pt-qrow">
                  <span className="fw-pt-qrow-b">
                    <span className="fw-pt-inline">
                      <Tag tone={check.status === 'PASSED' ? 'success' : check.status === 'FAILED' ? 'danger' : 'neutral'}>{t(`production.quality.finalState.${check.status}`, { date: check.on ? day(check.on) : '—' })}</Tag>
                      <span>{t('production.quality.finalRow', { number: check.number ?? '—', checked: check.checked })}</span>
                    </span>
                    {check.inspected !== null && check.lot !== null ? <span className="fw-pt-sub">{t('productionTab.problems.inspected', { inspected: check.inspected, lot: check.lot })}</span> : null}
                    {check.defects ? <span className="fw-pt-sub">{t('productionTab.problems.defects', check.defects)}</span> : null}
                    {check.shared ? <span className="fw-pt-sub">{t('productionTab.problems.sharedCheck')}</span> : null}
                  </span>
                  {/* F-SA-266: quality is discussed in an office note only. */}
                  {mayDiscuss ? <DiscussDoor order={order} part={t('discuss.quality', { number: check.number ?? '—' })} target={{ kind: 'WorkOrder', id: check.workOrderId }} officeOnly align="end" /> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {ncrs === null && finals !== null && withheld.has('quality.ncrs') ? <Quiet>{t('productionTab.problems.qualityWithheld')}</Quiet> : null}
          {ncrs && ncrs.length > 0 ? (
            <ul className="fw-pt-units">
              {ncrs.map((ncr) => (
                <li key={ncr.id}>
                  <span className="fw-pt-inline">
                    <Link className="fw-pt-link" href={ncrHref(ncr.id, ncr.number)}>
                      {ncr.number}
                    </Link>
                    <Tag tone={ncr.severity === 'CRITICAL' ? 'danger' : ncr.severity === 'MAJOR' ? 'warning' : 'neutral'}>{n(`severity.${ncr.severity}`)}</Tag>
                    <span className="fw-pt-sub">{n(`stage.${ncr.stage}`)}</span>
                  </span>
                  {ncr.title ? <span className="fw-pt-sub">{ncr.title}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {raiseFrom ? (
            <Link className="fw-pt-link" href={newNcrAddress(model.prefix, 'Inspection', raiseFrom)}>
              {t('productionTab.problems.raiseNcr')}
            </Link>
          ) : null}
        </div> : null}
      </div>
    )
  return (
    <Section id="holds"
      {...sectionMarkOf(model.flow, 'holds')}
      title={t('productionTab.problems.title')}
      // owr-a-f8a (W16; prototype rec.js:459 `n: (stops + F.fasks.length) || null`): the head's count — what stops the order and the floor's
      // asks that wait (none: no chip); the design face only.
      count={flow ? stops + floorCount || null : undefined}
      answer={flow ? flowAnswer : answer}
      buttons={flow ? [...(holdDoor ? [holdDoor] : []), ...(restrictDoor ? [restrictDoor] : [])] : undefined}
      info={<p>{t('productionTab.problems.infoBody')}</p>}
    >
      {body}
      {/* owr-s2-9w G1: "The customer's answer" while it is open. */}
      {floor ? <FloorAnswerWindow model={floor} actions={actions?.floorAsks} /> : null}
    </Section>
  )
}
