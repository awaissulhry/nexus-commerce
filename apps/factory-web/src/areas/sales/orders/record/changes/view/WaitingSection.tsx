'use client'

import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { useSearchParams } from 'next/navigation'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { TEAM_WORDS, type ApplyTeam } from '@nexus/factory-domain/sales/change-requests/apply-plan'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { useProductionWords } from '../../../../../../lib/production/words'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { tabHref } from '../../../../../_shared/record-frame/address'
import { said } from '../../../../../home/approvals/requests/model'
import type { Order } from '../../../api'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-37a: the customer's short name (the design's custOf(o).name; the ONE rule)
import { CHANGE_YES_KIND, NAMESPACE as DEPTH, yesDoorOf } from '../../../depth/model'
import { YesDoorView } from '../../../depth/view/DepthBand'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { orderWaitingOf, readOf, rowWordsOf } from '../../overview/model'
import { PartFailed, Section } from '../../../../../../lib/record-sections/Kit' // F-OC-101 (L6): the Production kit, in place
import { SectionCount } from '../../../../../../lib/record-sections/Kit' // owr-s2-16: a group's count chip
import { Factory } from 'lucide-react' // owr-s2-16: the head's Production door
import { ArrowLeftRight, Banknote, Check, File, Hourglass, Image as ImageIcon, Package, Pause, Pencil, Printer, Tag as TagIcon, TriangleAlert, Truck, Undo2, UserCheck, type LucideIcon } from 'lucide-react' // owr-s2-waits2 (L-6): P's row icons
import { waitIconOf, type WaitIcon } from '../../overview/waits' // owr-s2-waits2 (L-6)
import { useFlowWords } from '../../flow-words' // owr-s2-16
import { AnswerDoor, RowAge, StillDoorView, WaitingDoorView } from '../../view/RequestsSection' // the rows' doors, shared with Overview
import { dayTimeOf, WAITING_ALIASES } from '../layout'
import { askWordsOf, stillGroupsOf, type StillGroup } from '../model'
import { countsOf, holdsPointerOf, lastRevisionOf, lateDaysOf, mineCountOf, stillItemsOf, stillWordsOf, waitingAnswerOf, waitingItemOf, type StillItem, type WaitingAnswer, type WaitingItem } from '../waiting'
import { RowMenu } from './RowMenu' // F-OC-302: the ONE row ⋯
import { FirstRead } from '../../../../../../lib/stand-still/FirstRead'
import { CustomerOverrideContext } from '../../../../../_shared/customer-override/slot'
import './changes.css'

/** The catalogues Waiting's rows say their words in (Your turn, an approval's state, the old change's approval body). */
const APPROVALS_NS = 'approvals'
const RECORD_APPROVALS_NS = 'record-approvals'
/** F-OC-103: what the customer reads in its portal's "Waiting for you" (`row.<KIND>`: "Approve the artwork SEED-SO-0002"). */
const PORTAL_WAITING_NS = 'portal-waiting'

/**
 * F-OC-101 … 104 (order CHANGES tab, 10-design §3; 18-lead-settles L1, L2, L4, L11) — section 1, Waiting (#waiting; #still-to-do and
 * #work-order-changes land here): what waits for an answer or a step on this order, whose turn, how long, and its one door. ONE list:
 * the rows of `orderWaitingOf`, the call Overview's card and the Changes badge make, in Overview's three groups and words (D8) —
 * Waiting on us · Waiting on {customer} · Still to do — always stacked; a group with nothing in it is one quiet line at the foot.
 * The head: one answer, "N are your turn", "As of 10:44" (the ages count to the read's own time), one ⓘ. Reading: skeleton rows;
 * failed: one line with Try again (the rest of the tab still draws); nothing at all: the head's one line.
 */
export function WaitingSection(props: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  return (
    <WithMessages namespaces={[APPROVALS_NS, RECORD_APPROVALS_NS, DEPTH, PORTAL_WAITING_NS /* F-OC-103 */]}>
      <Waiting {...props} />
    </WithMessages>
  )
}

/**
 * owr-s2-waits (look L-4; P rec.js:98 Overview's "Asks & changes" draws `waitingGroups(door, o).html`, the same rows as Changes) — the
 * groups of the ONE waiting list as Changes › Waiting draws them, for Overview's card: its own catalogues around it. `scope` 'overview':
 * no row or group address (#still-to-do and the rows' anchors stay Changes'); `readOnly`: the words, no door (the card's own rule).
 */
export function WaitingGroupsPart(props: WaitingGroupsProps) {
  return (
    <WithMessages namespaces={[APPROVALS_NS, RECORD_APPROVALS_NS, DEPTH, PORTAL_WAITING_NS]}>
      <WaitingGroups {...props} />
    </WithMessages>
  )
}

/** "Today 10:44" / "20/11/2026 10:44" — a row's time against the read's own (walk 13). */
function useWhen(asOf: string | null): (at: string) => string {
  const t = useT('orders')
  const locale = useLocale()
  return (at: string) => {
    const day = dayTimeOf(at, asOf, locale)
    return day.today ? t('changesTab.today', { time: day.time }) : t('changesTab.dayTime', { date: day.date, time: day.time })
  }
}

function Waiting({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const search = useSearchParams()?.toString() ?? ''
  const waiting = orderWaitingOf(order, model, locale)
  const title = t('changesTab.waiting.title')
  const customer = (order.party ? customerNameOf(order.party) : '')
  const asOf = readOf(model.production)?.asOf ?? null
  const when = useWhen(asOf)
  const answerWords = (answer: WaitingAnswer): string =>
    answer.kind === 'nothing'
      ? t('changesTab.waiting.nothing')
      : answer.kind === 'steps'
        ? t('changesTab.waiting.onlySteps', { count: answer.count })
        : t('changesTab.waiting.total', { count: answer.count, parts: answer.parts.map((part) => t(part.key, { ...part.params, customer })).join(', ') })
  // L4: the one pointer to Production, only while the order has a hold or a date waiting (never on a cancelled order).
  const pointer = holdsPointerOf(waiting, order.status)
  const pointerLink = pointer ? (
    <TabLink className="fw-pt-link" href={`${tabHref(`${model.prefix}/sales/orders/${order.id}`, 'production', search)}#${pointer}`}>
      {t('changesTab.waiting.holdsAndDates')}
    </TabLink>
  ) : null
  const info = (
    <>
      <p>{t('changesTab.waiting.info')}</p>
    </>
  )
  // walk 13: "As of 10:44" today (the picture's), the day only on another day.
  // owr-s2-16 (look round 2 M-48; prototype rec.js changesTab "Waiting" acts): the head's door to Production (holds and dates live there).
  const f = useFlowWords()
  const productionDoor = (
    <Button size="sm" variant="secondary" asChild>
      <TabLink href={`${tabHref(`${model.prefix}/sales/orders/${order.id}`, 'production', search)}${pointer ? `#${pointer}` : ''}`}>
        <Factory size={14} aria-hidden /> {f('owr.waiting.production')}
      </TabLink>
    </Button>
  )
  const stamp = asOf ? <span className="fw-pt-asof">{t('changesTab.waiting.asOf', { when: dayTimeOf(asOf, asOf, locale).today ? dayTimeOf(asOf, asOf, locale).time : when(asOf) })}</span> : null
  // F-OC-105: the two cards that went into Waiting keep their addresses (the band's "Open", Overview's "N more on Changes ›", the
  // dock's change lines): an element at its top; Still to do's own group carries #still-to-do when it is drawn.
  const aliases = (stillDrawn: boolean) => WAITING_ALIASES.filter((alias) => !(stillDrawn && alias === 'still-to-do')).map((alias) => <span key={alias} id={alias} className="fw-oc-alias" tabIndex={-1} />)
  if (waiting.status !== 'ready') {
    // What the page knows already (the header's own list, the payments, the files) waits whatever the production read says: its rows have their place.
    const before = waiting.status === 'loading' ? orderWaitingOf(order, { ...model, production: null }, locale) : null
    const known = before?.status === 'ready' && !before.card.nothing ? before.card : null
    return (
      <Section id="waiting" {...sectionMarkOf(model.flow, 'waiting')} title={title} answer={waiting.status === 'loading' ? t('changesTab.waiting.reading') : null} info={info} more={known && model.flow ? productionDoor : undefined}>
        {aliases(false)}
        {/* What waits makes it many times as high: the sections under it come with it. */}
        {waiting.status === 'loading' ? <FirstRead /> : null}
        {waiting.status === 'failed' ? <PartFailed part={title} problem={waiting.problem} onRetry={() => actions?.onRetryProduction?.()} /> : known ? <WaitingCome order={order} model={model} card={known} /> : null}
      </Section>
    )
  }
  const counts = countsOf(waiting.card)
  const answer = waitingAnswerOf(counts)
  // owr-s2-f3 (row 7; P rec.js:518): the customer's open "I paid" notices are rows of the list ("The customer says it paid: check the bank
  // and record it" · Open Money), counted — the separate group went.
  const also = waiting.card.also.length > 0 // N14: rows the header does not count
  if (answer.kind === 'nothing' && !also) {
    // Nothing waits: the whole section is its head's one line — the last change and, L4, where holds and dates are.
    const last = lastRevisionOf(model.depth?.changes?.value?.changes ?? model.amendments?.value?.amendments ?? null)
    return (
      <Section
        id="waiting"
        {...sectionMarkOf(model.flow, 'waiting')}
        title={title}
        answer={
          <>
            {[answerWords(answer), last ? t('changesTab.waiting.lastRevision', { revision: last.revision, date: formatDate(last.at, { locale }) }) : null].filter(Boolean).join(' ')}
            {pointerLink ? <> · {pointerLink}</> : null}
          </>
        }
        info={info}
        more={stamp}
      >
        {aliases(false)}
      </Section>
    )
  }
  const onUs = waiting.card.onUs.map((row) => waitingItemOf(row, model.can))
  const onCustomer = waiting.card.onCustomer.map((row) => waitingItemOf(row, model.can))
  const todo = waiting.card.todo.map((row) => waitingItemOf(row, model.can)) // owr-s2-f3: P's Still to do rows
  const mine = mineCountOf([...onUs, ...onCustomer, ...todo], waiting.card.still)
  // The groups with nothing in them: one quiet line at the foot (never an empty box), then L4's pointer.
  // owr-s2-waits2 (look L-6; P rec.js waitingGroups): the real page draws no line for an empty group.
  const none = model.flow ? [] : [counts.onUs === 0 ? t('changesTab.waiting.noneUs') : null, counts.onCustomer === 0 ? t('changesTab.waiting.noneCustomer', { customer: customer.replace(/\.$/, '') /* walk 13: "S.r.l.." */ }) : null, counts.still === 0 ? t('changes.still.none') : null].filter(Boolean)
  // F-OC-104: the work orders of the order this reader does not reach — counted, never named (a shared work order is "a work order").
  const leftOut = readOf(model.production)?.changes?.stillToDo?.workOrdersLeftOut ?? 0
  return (
    <Section
      id="waiting"
      {...sectionMarkOf(model.flow, 'waiting')}
      title={title}
      answer={
        answer.kind === 'nothing' ? (
          <b>{answerWords(answer)}</b>
        ) : model.flow ? (
          // owr-s2-waits2 (look L-6; P rec.js:590): "<b>5 things wait:</b> 1 on us, 3 on Seed Racing, 1 still to do · <b>1 is your turn</b>."
          <>
            <b>{f('owr.waiting.head', { count: counts.onUs + counts.onCustomer + counts.still })}</b>{' '}
            {[counts.onUs > 0 ? t('changesTab.waiting.partUs', { count: counts.onUs }) : null, counts.onCustomer > 0 ? t('changesTab.waiting.partCustomer', { count: counts.onCustomer, customer }) : null, counts.still > 0 ? f('owr.waiting.partStill', { count: counts.still }) : null].filter(Boolean).join(', ')}
            {mine > 0 ? (
              <>
                {' · '}
                <b>{t('changesTab.waiting.mine', { count: mine })}</b>
              </>
            ) : null}
            .
          </>
        ) : (
        <>
          {answerWords(answer)}
          {mine > 0 ? (
            <>
              {' '}
              {/* owr-s2-16 (look round 2 M-48; prototype rec.js waitingGroups): "1 is your turn." in bold words, not a chip. */}
              <Tag tone="warning">{t('changesTab.waiting.mine', { count: mine })}</Tag>
            </>
          ) : null}
        </>
        )
      }
      info={info}
      more={model.flow ? productionDoor : stamp}
    >
      {aliases(counts.still > 0)}
      <WaitingGroups order={order} model={model} actions={actions} card={waiting.card} asOf={asOf} scope="changes" />
      {leftOut > 0 ? <p className="fw-pt-quiet">{t('changes.still.leftOut', { count: leftOut })}</p> : null}
      {none.length > 0 || (pointerLink && !model.flow) ? (
        <p className="fw-pt-quiet fw-oc-foot">
          {none.join(' ')}
          {none.length > 0 && pointerLink && !model.flow ? ' · ' : null}
          {model.flow ? null : pointerLink}
        </p>
      ) : null}
    </Section>
  )
}

/** The rows that are known, as grey boxes of their own size at every width: nobody reads or presses them yet, and no door of theirs asks anything. */
function WaitingCome({ order, model, card }: Pick<WaitingGroupsProps, 'order' | 'model' | 'card'>) {
  return (
    <div className="fw-oc-comes" aria-hidden inert>
      <CustomerOverrideContext.Provider value={null}>
        <WaitingGroups order={order} model={model} card={card} asOf={null} scope="overview" />
      </CustomerOverrideContext.Provider>
    </div>
  )
}

interface WaitingGroupsProps {
  readonly order: Order
  readonly model: OrderRecordModel
  readonly actions?: OrderRecordActions
  readonly card: Extract<ReturnType<typeof orderWaitingOf>, { status: 'ready' }>['card']
  readonly asOf: string | null
  /** 'changes': THE place (#still-to-do, the rows' anchors); 'overview': the same rows on Overview's card, no address. */
  readonly scope: 'changes' | 'overview'
  /** Read-only on the page: the words, no door. */
  readonly readOnly?: boolean
}

/** Waiting on us · Waiting on {customer} · Still to do — each group's head and its rows (Changes › Waiting; owr-s2-waits: Overview too). */
function WaitingGroups({ order, model, actions, card, asOf, scope, readOnly = false }: WaitingGroupsProps) {
  const t = useT('orders')
  const f = useFlowWords()
  const frame = useRecordFrame() // F-OC-103: Manage in the thread… opens the dock's Approvals window
  const when = useWhen(asOf)
  const customer = order.party ? customerNameOf(order.party) : ''
  const anchors = scope === 'changes'
  const ids = scope === 'changes' ? 'fw-oc-g' : 'fw-so-g'
  const counts = countsOf(card)
  const onUs = card.onUs.map((row) => waitingItemOf(row, model.can))
  const onCustomer = card.onCustomer.map((row) => waitingItemOf(row, model.can))
  const todo = card.todo.map((row) => waitingItemOf(row, model.can)) // owr-s2-f3: P's Still to do rows
  const rowOf = (item: WaitingItem) => <WaitingItemRow key={item.row.key} item={item} order={order} model={model} actions={actions} asOf={asOf} when={when} anchors={anchors} readOnly={readOnly} />
  return (
    <div className={model.flow ? 'fw-oc-groups is-flow' : 'fw-oc-groups'}>
      {onUs.length > 0 && (
        <div className="fw-oc-grp" role="group" aria-labelledby={`${ids}-us`}>
          <div className="fw-oc-grp-h">
            <h3 id={`${ids}-us`}>{model.flow ? <GroupHead words={f('owr.waiting.onUs')} count={onUs.length} /> : t('waiting.onUs', { count: onUs.length })}</h3>
          </div>
          {onUs.map(rowOf)}
        </div>
      )}
      {onCustomer.length > 0 && (
        <div className="fw-oc-grp" role="group" aria-labelledby={`${ids}-customer`}>
          <div className="fw-oc-grp-h">
            <h3 id={`${ids}-customer`}>{model.flow ? <GroupHead words={f('owr.waiting.onCustomer', { customer })} count={onCustomer.length} /> : t('waiting.onCustomer', { count: onCustomer.length, customer })}</h3>
            {/* F-OC-103: ask, see and take back what we asked them — the dock's Approvals window (partners.approvals.ask only).
                owr-s2-27 (look round 3 M-48; prototype rec.js waitingGroups `.fg-h`): the design's group head is its words and count only —
                on the real page (the flow's face) no "Manage in the thread…" link; the chat's own Approvals door stays in the chat. */}
            {model.can.askCustomer && frame?.openDoor && !model.flow ? (
              <>
                <span className="fw-oc-sp" />
                <Button size="sm" variant="link" inline onClick={() => frame.openDoor?.('approve')}>
                  {t('changesTab.waiting.manage')}
                </Button>
              </>
            ) : null}
          </div>
          {onCustomer.map(rowOf)}
        </div>
      )}
      {/* F-OC-104: Still to do, one group per accepted change (#still-to-do lands here: the band's "Open").
          owr-s2-f3 (P rec.js:520-523): P's own rows first (print, a lost page, how it ships, a shipment), then the accepted-change steps. */}
      {counts.still > 0 && (
        <div className="fw-oc-grp" role="group" aria-labelledby={`${ids}-still`} id={anchors ? 'still-to-do' : undefined} tabIndex={anchors ? -1 : undefined}>
          <div className="fw-oc-grp-h">
            <h3 id={`${ids}-still`}>{model.flow ? <GroupHead words={f('owr.waiting.still')} count={counts.still} /> : t('overview.requests.still', { count: counts.still })}</h3>
          </div>
          {todo.map(rowOf)}
          {stillGroupsOf(card.still, model.requests?.value ?? []).map((group) => (
            <StillGroupView key={`${group.requestId ?? 'office'}:${group.revision ?? ''}:${group.since}`} group={group} order={order} model={model} actions={actions} asOf={asOf} when={when} anchors={anchors} readOnly={readOnly} />
          ))}
        </div>
      )}
      {/* N14 (Session 3; "One number everywhere"): what the header does not count — each with its door, no number, no "your turn". */}
      {card.also.length > 0 && (
        <div className="fw-oc-grp" role="group" aria-labelledby={`${ids}-also`}>
          <div className="fw-oc-grp-h">
            <h3 id={`${ids}-also`}>{model.flow ? <span className="fw-oc-grp-t">{f('owr.waiting.also')}</span> : f('owr.waiting.also')}</h3>
          </div>
          {card.also.map((row) => (
            <WaitingItemRow key={row.key} quiet item={waitingItemOf(row, model.can)} order={order} model={model} actions={actions} asOf={asOf} when={when} anchors={anchors} readOnly={readOnly} />
          ))}
        </div>
      )}
    </div>
  )
}

/** owr-s2-16 (look round 2 M-48; prototype rec.js waitingGroups `.fg-h`): a group's head — its words in capitals, then its count chip. */
function GroupHead({ words, count }: { words: string; count: number }) {
  return (
    <span className="fw-oc-grp-t">
      {words} <SectionCount count={count} />
    </span>
  )
}

/** owr-s2-waits2 (look L-6; P rec.js:498-526 `add(side, icon, …)`, v2.css:884 `.reqrow > .ic` 15 px): P's icon of a row, by P's name. */
const WAIT_ICONS: Readonly<Record<WaitIcon, LucideIcon>> = { swap: ArrowLeftRight, pause: Pause, image: ImageIcon, pencil: Pencil, usercheck: UserCheck, file: File, bank: Banknote, alert: TriangleAlert, undo: Undo2, hourglass: Hourglass, printer: Printer, truck: Truck, package: Package, tag: TagIcon, check: Check }
function RowIcon({ icon }: { icon: WaitIcon }) {
  const Icon = WAIT_ICONS[icon]
  return <Icon className="fw-oc-crow-ic" aria-hidden />
}

// ---- F-OC-102: one row — words | detail | who + age | one door (the door only for who acts; the others read who does it) ----
function WaitingItemRow({ item, order, model, actions, asOf, when, anchors = true, readOnly = false, quiet = false }: { item: WaitingItem; /** N14: not counted by the header — its door, no "your turn". */ quiet?: boolean; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; asOf: string | null; when: (at: string) => string; anchors?: boolean; readOnly?: boolean }) {
  const t = useT('orders')
  const a = useT(APPROVALS_NS)
  const ra = useT(RECORD_APPROVALS_NS)
  const d = useT(DEPTH)
  const p = useT(PORTAL_WAITING_NS) // F-OC-103
  const fw = useFlowWords() // owr-s2-f3: the floor's words a P row names
  const w = useProductionWords()
  const locale = useLocale()
  const search = useSearchParams()?.toString() ?? ''
  const { row } = item
  const door = row.door
  const request = door.kind === 'answer' ? door.request : null
  // An approval we asked, as this reader may read it (partners.approvals.view: its own question), as Overview's card says it.
  const approval = row.ref?.type === 'ApprovalRequest' ? ((model.askedOfCustomer?.value ?? []).find((entry) => entry.id === row.ref!.id) ?? null) : null
  // owr-s2-waits (look L-5; P rec.js:508-509 rows 9 / 10): on the real page the design's and the changed order's wait say the server's
  // words (production-read: P's) — never the approval's own question, no state pill.
  const pWords = !!model.flow && (row.p === 9 || row.p === 10)
  const words =
    door.kind === 'yes'
      ? door.task.kind === CHANGE_YES_KIND // fx8: our approval of an old change, in this tab's words
        ? t('changesTab.row.approvalChange')
        : t('changesTab.row.approval', { kind: locale === 'en' ? door.task.kindLabel.en : door.task.kindLabel.it })
      : (pWords || !approval?.question ? null : questionIn(approval.question, locale)) ??
        rowWordsOf(row, { t, kindWords: (kind) => w.t(`parts.request.kind.${kind}`), locale, customer: (order.party ? customerNameOf(order.party) : ''), askWords: (asked) => askWordsOf(asked, { kind: w.t(`parts.request.kind.${asked.kind}`), say: t, day: w.day }), flow: fw /* owr-s2-f3 */ })
  // The detail lines: who asked and when, their words, what it meant when they asked, what the customer reads of it.
  const detail: { key: string; text: string; quote?: boolean }[] = []
  if (request) {
    if (request.askedBy) detail.push({ key: 'by', text: t('changesTab.row.askedBy', { name: request.askedBy, when: when(request.askedAt) }) })
    if (request.note) detail.push({ key: 'note', text: `“${request.note}”`, quote: true })
    const impact = [request.impact?.earliest?.words, request.impact?.pricedWords].flatMap((part) => (part ? [said(part, locale)] : []))
    if (impact.length > 0) detail.push({ key: 'impact', text: t('changesTab.row.whenAsked', { words: impact.join(' · ') }) })
    detail.push({ key: 'sees', text: t('changesTab.row.theySee', { words: said(request.standing, locale) }), quote: true })
  }
  if (door.kind === 'yes') {
    detail.push({ key: 'by', text: t('changesTab.row.askedBy', { name: door.task.requester.name, when: when(door.task.requestedAt) }) })
    detail.push({ key: 'body', text: d('changeYes.waitingBody') })
  }
  // ---- F-OC-103: what waits on the customer — by when (the read's `due`, else the approval's own), how late, what they see ----
  const counter = door.kind === 'open' ? (door.request?.counter ?? null) : null
  const due = row.due ?? approval?.dueAt ?? null
  const late = item.face === 'asked' ? lateDaysOf(due, asOf) : null
  if (counter) {
    // Our counter-offer: what we offered, and the day it lapses (B-OC-003; not said until the server sends it).
    detail.push({ key: 'offer', text: said(counter.offer, locale) })
    if (counter.dueAt) detail.push({ key: 'lapses', text: t('changesTab.row.lapses', { date: formatDate(counter.dueAt, { locale }) }) })
  } else if (due && item.face === 'asked') detail.push({ key: 'due', text: t('changes.onCustomer.due', { date: formatDate(due, { locale }) }) })
  if (row.task?.label) detail.push({ key: 'task', text: row.task.label }) // a portal task: the record it is about
  const sees = approval ? p(`row.${approval.kind}`, { label: locale === 'en' ? approval.record.words.en : approval.record.words.it }) : null
  if (approval && sees && sees !== `row.${approval.kind}`) detail.push({ key: 'sees', text: t('changesTab.row.theySee', { words: sees }), quote: true })
  // ---- end F-OC-103
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  return (
    <div className={item.mine && !quiet && model.flow ? 'fw-oc-crow is-mine' : 'fw-oc-crow'} id={anchors ? (item.anchor ?? undefined) : undefined} tabIndex={anchors && item.anchor ? -1 : undefined}>
      {model.flow ? <RowIcon icon={waitIconOf(row)} /> : null}
      <div className="fw-oc-crow-h">
        <b>{words}</b>
        {approval && !pWords && <Pill tone="warning">{ra(`status.${approval.status}`)}</Pill>}
        {late !== null && <Tag tone="danger">{t('changesTab.row.late', { count: late })}</Tag>}
      </div>
      <div className="fw-oc-crow-x">
        {detail.map((line) => (
          <span key={line.key} className={line.quote ? 'fw-oc-q' : undefined}>
            {line.text}
          </span>
        ))}
      </div>
      <div className="fw-oc-crow-m">
        {/* owr-s2-waits2 (L-6; P waitingGroups `your turn`): the real page says P's word, lower case. */}
        {item.mine && !quiet ? model.flow ? <span className="fw-oc-turn">{t('waits.yourTurn')}</span> : <Tag tone="warning">{a('customerRequest.next.state.yourTurn')}</Tag> : null}
        {item.who && <span>{t(item.who.key, item.who.params)}</span>}
        <RowAge since={row.since} asOf={asOf} />
      </div>
      <div className="fw-oc-crow-d">
        {readOnly ? null : item.face === 'request' ? (
          <>
            {/* Answer… opens the ONE review window on this page — only for the team that answers the kind (the others read who does). */}
            {/* owr-s2-4 (M-48; prototype rec.js waitingGroups): on the real page ONE plain button per row (the page's filled button is the head's). */}
            {item.mine && request && <AnswerDoor request={request} model={model} plain={!!model.flow} />}
          </>
        ) : item.face === 'problem' ? (
          // L2: a pointer — the problem is answered on Production › Problems & holds (its Reply lives there).
          <Button size="sm" variant="quiet" asChild>
            <TabLink href={`${tabHref(recordHref, 'production', search)}#holds`}>{t('waiting.go.production')}</TabLink>
          </Button>
        ) : door.kind === 'yes' ? (
          // Our approval of an old change: Confirm / Refuse… for its approver only, in place (THE place on this tab).
          item.mine ? <YesDoorView door={yesDoorOf(door.task, model.busy)} onYes={actions?.yes} /> : null
        ) : (
          <WaitingDoorView door={door} order={order} model={model} actions={actions} here="changes" />
        )}
        {/* F-OC-302: the ONE row ⋯ — Discuss a request (by its reference: the customer reads its own words) · Copy link to this row.
            owr-s2-4 (M-48): the design's row has ONE button and no ⋯ — on the real page the ⋯ is not drawn (the chat is the panel's). */}
        {model.flow ? null : <RowMenu order={order} prefix={model.prefix} label={t('changesTab.menu.label')} anchor={item.anchor} discuss={request && model.people?.mayNote !== false /* fx6 (walk 1): Discuss only with threads.post */ ? { part: t('discuss.request', { kind: w.t(`parts.request.kind.${request.kind}`) }), target: { kind: 'OrderChangeRequest', id: request.id } } : null} discussLabel={request ? t('changesTab.menu.discussRequest', { kind: w.t(`parts.request.kind.${request.kind}`).toLocaleLowerCase(locale) }) /* fx8 */ : null} />}
      </div>
    </div>
  )
}
// ---- end F-OC-102

// ---- F-OC-104 (10-design §3; L1): Still to do — the head of each accepted change, its rows under it ----------------------------
function StillGroupView({ group, order, model, actions, asOf, when, anchors = true, readOnly = false }: { group: StillGroup; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; asOf: string | null; when: (at: string) => string; anchors?: boolean; readOnly?: boolean }) {
  const t = useT('orders')
  const w = useProductionWords()
  // "Change accepted · 20/11/2026 10:40" (the customer's request it carries out) · "Revision 3 · 19/11/2026 10:40" (the office's own,
  // B-OC-006) · "Office change · …" until the read names the revision.
  const head = group.request
    ? t('changes.still.changeOf', { kind: w.t(`parts.request.kind.${group.request.kind}`), when: when(group.since) })
    : group.revision !== null
      ? t('changesTab.still.revision', { revision: group.revision, when: when(group.since) })
      : t('changes.still.office', { when: when(group.since) })
  return (
    <>
      <div className="fw-oc-chg-h">
        <span>{head}</span>
      </div>
      {stillItemsOf(group.rows).map((item) => (
        <StillItemRow key={`${item.row.kind}:${item.row.ref?.id ?? item.index}`} item={item} order={order} model={model} actions={actions} asOf={asOf} when={when} anchors={anchors} readOnly={readOnly} />
      ))}
    </>
  )
}

function StillItemRow({ item, order, model, actions, asOf, when, anchors = true, readOnly = false }: { item: StillItem; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; asOf: string | null; when: (at: string) => string; anchors?: boolean; readOnly?: boolean }) {
  const t = useT('orders')
  const a = useT(APPROVALS_NS)
  const locale = useLocale()
  const search = useSearchParams()?.toString() ?? ''
  const { row } = item
  const team = TEAM_WORDS[row.waitingOn as ApplyTeam]
  // A work-order change in ONE sentence — the same builder as Production's strip ("Make 1 fewer on SEED-WO-0411: SEED-JKT-02 · Red —
  // the customer changed line 2"); the read's words when the change itself is not read here.
  const words = stillWordsOf(row, model.orderChanges?.list?.value, order.lines, t, locale) // fx6 (walk 7): the ONE sentence
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  const anchor = anchors && row.ref ? `still-${row.kind}-${row.ref.id}` : undefined
  return (
    <div className="fw-oc-crow" id={anchor} tabIndex={anchor ? -1 : undefined}>
      {model.flow ? <RowIcon icon="hourglass" /> : null /* owr-s2-waits2 (L-6): an accepted change's step has no P row: P's waiting icon */}
      <div className="fw-oc-crow-h">
        <b>{words}</b>
      </div>
      <div className="fw-oc-crow-x">
        {/* B-OC-007: the workshop told by itself when this change is applied — its sub-line, never a row of its own. */}
        {item.workshops.map((workshop, index) => (
          <span key={workshop.ref?.id ?? index} className="fw-oc-q">
            {said(workshop.words, locale)}
          </span>
        ))}
      </div>
      <div className="fw-oc-crow-m">
        {row.mayAct && <Tag tone="warning">{a('customerRequest.next.state.yourTurn')}</Tag>}
        {/* fx6 (walk 4, L1): a work-order change says who decides and since when — the same words for every reader. */}
        {row.kind === 'WORK_ORDER_CHANGE' ? <span>{t('changesTab.still.waitsPlanner', { when: when(row.since) })}</span> : team && <span>{said(team, locale)}</span>}
        <RowAge since={row.since} asOf={asOf} />
      </div>
      <div className="fw-oc-crow-d">
        {readOnly ? null : row.kind === 'REPROMISE' ? (
          // A new date from planning: THE path is Production › Dates & plan (accepted or declined there, with the dates and the tick).
          <Button size="sm" variant="quiet" asChild>
            <TabLink href={`${tabHref(recordHref, 'production', search)}#dates`}>{t('changesTab.still.newDates')}</TabLink>
          </Button>
        ) : row.kind === 'EXTRA_PIECES' && row.ref?.type === 'SalesOrderAmendment' ? (
          // Charged extra pieces wait for the customer's new yes: see it in the customer's agreement (no amount here).
          <Button size="sm" variant="quiet" asChild>
            <a href="#confirmation">{t('changesTab.still.seeYes')}</a>
          </Button>
        ) : (
          <StillDoorView row={row} order={order} model={model} actions={actions} heldWords={false} />
        )}
        <RowMenu order={order} prefix={model.prefix} label={t('changesTab.menu.label')} anchor={anchor ?? null} />
      </div>
    </div>
  )
}
// ---- end F-OC-104
