'use client'

import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { WaitDoorButton } from '../../../../../lib/order-waits/view/WaitDoorButton' // N14
import { createContext, useContext } from 'react' // owr-s2-f3: the page's windows a waiting row opens
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../../lib/i18n/provider' // F-OP-116: useScopedT
import { useProductionWords } from '../../../../../lib/production/words'
import { WithMessages } from '../../../../../record-panels/i18n'
import { answerHeld, waitsForMe } from '../../../../home/approvals/requests/model'
import type { BrandRequest } from '../../../../home/approvals/requests/api'
import { recordAddress } from '../../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import { readOf } from '../overview/model'
import type { Order } from '../../api'
import { askWordsOf, type StillRowOf } from '../changes/model'
import { stillDoorsOf } from '../changes/model' // F-OP-116
import { rowAgeOf } from '../changes/model' // F-OO-204: a waiting row's age
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
// ---- F-OP-103: a row of the ONE waiting list and its one door (the review window, the thread, the yes, the payment, a tab) ----
import { useSearchParams } from 'next/navigation'
import { useRecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { tabHref } from '../../../../_shared/record-frame/address'
import { TabLink } from '../../../../../lib/tab-link/TabLink'
import { YesDoorView } from '../../depth/view/DepthBand'
import { yesDoorOf } from '../../depth/model'
import { orderWaitingOf, rowWordsOf, type WaitAct, type WaitingDoor, type WaitingRow } from '../overview/model'
import { useFlowWords } from '../flow-words' // owr-s2-f3: P's doors and the floor's words (order-record-flow)
import { SendDesignDoor } from './overview/FlowParts' // owr-s2-f3 (rows 3, 4): the ONE "Send the design for approval"
import { rowAnchor } from '../dock/discuss' // owr-s2-f3 (row 18): a shipment's row on Shipments
import { rowActsOf } from '../../../../../lib/production/work-order-acts/model' // F-OP-116: the row's own Lift rule
// F-CO-K2: a row of Overview's card and its age are the shared overview kit's (GroupRow, RowAge); the order's RowAge is its words over it
import { GroupRow, RowAge as KitRowAge } from '../../../../../lib/record-overview/Overview'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-41 step 4: the customer's short name, ONE rule
import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot' // owr-buildc-ns3 (no-stops S3): Decide for <customer>…

/** The words the request card's lines are written with (Home › Approvals' own: `approvals` customerRequest.*). */
const APPROVALS_NS = 'approvals'

/**
 * owr-s2-f3 (P rec.js:498-532): the page's windows a waiting row opens — the band's own (Print and start the work…, Ship…: S3's), Print
 * again… and "Done — tell the worker…" — mounted ONCE by the page (OrderRecordView provides this); absent (a design case): no such door.
 */
export interface WaitActs {
  readonly onAct: (act: Exclude<WaitAct, 'sendDesign'>) => void
  readonly onFloorDone: (callId: string) => void
  readonly onGiveDesigner?: (person: { readonly id: string; readonly name: string }) => void
}
export const WaitActsContext = createContext<WaitActs | null>(null)

// F-OC-102 (order CHANGES tab, 10-design §3): the two cards "Waiting on us" and "Waiting on the customer" went into Changes › Waiting
// (changes/view/WaitingSection.tsx: the ONE waiting list's rows, each with who does it, its age and its one door). This file keeps
// the parts Overview's card and the band draw with — and Changes' rows reuse: WaitingRowItem, WaitingDoorView, StillDoorView,
// RowAge, AnswerDoor and the band's notices.

// ---- F-SA-243 (sales page plan P5, R1; 14-change-flow §3.1, §3.4; review R-5): Answer… on this page, the band notices, Still to do ----

/** Answer…: a real link that opens the review window on this page; held in words when this reader's team does not answer the kind. */
export function AnswerDoor(props: { request: BrandRequest; model: OrderRecordModel; size?: 'sm'; /** owr-s2-4 (M-48): a plain button (a list row's ONE door), never the page's filled one. */ plain?: boolean }) {
  return (
    <WithMessages namespaces={[APPROVALS_NS]}>
      <Answer {...props} />
    </WithMessages>
  )
}

function Answer({ request, model, size = 'sm', plain = false }: { request: BrandRequest; model: OrderRecordModel; size?: 'sm'; plain?: boolean }) {
  const t = useT('orders')
  const a = useT(APPROVALS_NS)
  // F-CP-160: the reader's price grain (answerHeld holds a priced counter-offer's accept for a reader without it).
  const held = waitsForMe(request) ? null : answerHeld(request, 'accept', { offline: false, busy: false, price: model.can.price }, 'words')
  const href = model.requestDoor?.hrefOf(request.id) ?? null
  if (held || !href) {
    return (
      <Button size={size} heldReason={held ? a(held) : t('band.answerNone')}>
        {t('band.answer')}
      </Button>
    )
  }
  return (
    <Button size={size} variant={plain ? 'secondary' : 'primary'} asChild>
      <Link href={href} scroll={false}>
        {t('band.answer')}
      </Link>
    </Button>
  )
}

/**
 * The band's notices of this order's changes, in the ONE banner place (RecordNotices draws the most serious, "N more" behind).
 * owr-s2-f3 (row 16; P rec.js:89): ONE notice — "The customer asks for N changes. Nothing changes before your answer." · Answer… —
 * N = the waiting list's own rows of the customer's asks (P's row 1: every office reader reads it); Answer… opens today's ONE review
 * window on the oldest ask (held in words for a team that does not answer it). The second banner (Still to do decisions) went: its rows
 * and doors stay in Changes › Still to do.
 */
export function RequestBandNotices({ order, model }: { order: Order; model: OrderRecordModel }) {
  return (
    <WithMessages namespaces={[APPROVALS_NS]}>
      <BandNotices order={order} model={model} />
    </WithMessages>
  )
}

function BandNotices({ order, model }: { order: Order; model: OrderRecordModel }) {
  const t = useT('orders')
  const locale = useLocale()
  // owr-s2-f3 (row 16): the ONE waiting list's asks of the customer (P's row 1), oldest first — the same rows the card and Changes draw.
  const waiting = orderWaitingOf(order, model, locale)
  const asks = waiting.status === 'ready' ? waiting.card.onUs.filter((row) => row.p === 1) : []
  if (asks.length === 0) return null
  const oldest = asks.map((row) => (row.door.kind === 'answer' ? row.door.request : null)).find((request) => request !== null) ?? null
  return (
    <Banner tone="warning" title={t('waits.notice', { count: asks.length })} action={oldest ? <AnswerDoor request={oldest} model={model} plain /> : undefined}>
      {t('waits.noticeNothing')}
    </Banner>
  )
}

/**
 * F-OO-204 (11-design §5.3): a Still to do row's door, in place — ONE copy, drawn by Changes' rows and by Overview's card: Decide…
 * (the ONE decide window), Accept / Decline… (planning's re-promise), Done (a task, its own right), or a real link (Scrap ›,
 * Products ›, Subcontracting ›). Every write sends its version.
 * F-OC-104 (18-lead-settles L1; Production D2): a work-order change is ONE Decide… for who may decide it — the same door as
 * Production's strip — and words for everyone else ("Waits for a planner · told 20/11/2026, 10:40"), no button, no Details door; a
 * production task's Done is hidden without its right (the row's own team words say who does it).
 */
export function StillDoorView({ row, order, model, actions, heldWords = true }: { row: StillRowOf; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; /** fx6 (walk 4): Changes says who decides in its who column. */ heldWords?: boolean }) {
  const t = useT('orders')
  const locale = useLocale() // F-OC-104: the planner's words say the day
  const search = useSearchParams()?.toString() ?? '' // F-OP-116: the order's own tabs keep the dock's scope
  const door = stillDoorsOf(row, { prefix: model.prefix, record: `${model.prefix}/sales/orders/${order.id}`, address: (ref) => recordAddress({ type: ref.type, id: ref.id, label: ref.number ?? undefined, companyId: order.companyId, siteId: null }, OFFICE_PAGES), search })
  const busy = model.busy ? t('held.busy') : null
  return (
    <>
      {/* F-OP-116: the door in place. F-OC-104 (L1): ONE Decide… for who may decide; words for everyone else. */}
      {door.kind === 'change' &&
        (door.held ? (
          heldWords ? <span className="fw-so-hint">{t('changesTab.still.waitsPlanner', { when: formatDateTime(row.since, { locale }) }) /* fx6 (walk 4): since, never "told" */}</span> : null
        ) : (
          <Button size="sm" heldReason={busy} onClick={() => actions?.orderChanges?.onOpen?.(door.changeId)}>
            {t('productionTab.wo.decide')}
          </Button>
        ))}
      {door.kind === 'repromise' && (
        <>
          <Button size="sm" heldReason={door.held ? t('wo.repromiseHeld') : busy} onClick={() => actions?.links?.onAccept?.(door.proposalId)}>
            {t('links.rePromise.accept')}
          </Button>
          <Button size="sm" variant="quiet" heldReason={door.held ? t('wo.repromiseHeld') : busy} onClick={() => actions?.links?.onDeclineStart?.(door.proposalId)}>
            {t('links.rePromise.decline')}
          </Button>
        </>
      )}
      {/* F-OC-104: the task's Done only for who may tick it (its assignee or a work-order manager, B-OC-005); hidden otherwise. */}
      {door.kind === 'task' && !door.held && (
        <Button size="sm" heldReason={door.version === null ? t('held.busy') : busy} onClick={() => door.version !== null && actions?.onTaskDone?.(door.taskId, door.version)}>
          {t('changesTab.still.markDone') /* fx6 (walk 13) */}
        </Button>
      )}
      {door.kind === 'link' && (
        <Button size="sm" variant="quiet" asChild>
          <Link href={door.href}>{t(`wo.go.${door.label}`)}</Link>
        </Button>
      )}
    </>
  )
}

// ---- end F-SA-243

// ---- F-OP-103 (10-order-page §3.2): one row of the ONE waiting list — its words, since when, and its ONE door ---------------------
/** A waiting row: what waits (the API's words or the page's), since when, its door. */
// F-OO-204 (11-design §5.2, §5.4): on Overview's card a row is `words | age | door` — the age ("15 d") with its exact day in the
// title, no Discuss, and Read-only (`readOnly`) sees the words and the age, no door. A request is said whole as the band says it
// ("<Customer> asks: Change · line 10 · M 40 → 36"); an approval we asked says its own question and its due day.
// F-OC-105: Overview's face only — the Changes tab draws its own rows of the same list (changes/view/WaitingSection.tsx).
export function WaitingRowItem({ row, order, model, actions, readOnly = false, mine = false }: { row: WaitingRow; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; readOnly?: boolean; /** owr-s2-f3 (P waitingGroups): "your turn" — the row's door is this reader's. */ mine?: boolean }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-f3: the floor's words a P row names
  const w = useProductionWords()
  const locale = useLocale()
  const approval = row.ref?.type === 'ApprovalRequest' ? ((model.askedOfCustomer?.value ?? []).find((entry) => entry.id === row.ref!.id) ?? null) : null
  const due = approval?.dueAt ? t('changes.onCustomer.due', { date: formatDate(approval.dueAt, { locale }) }) : null
  const words =
    (approval?.question ? questionIn(approval.question, locale) : null) ??
    rowWordsOf(row, {
      t,
      kindWords: (kind) => w.t(`parts.request.kind.${kind}`),
      locale,
      customer: order.party ? customerNameOf(order.party) : '', // owr-s2-41 step 4: the short name (ONE rule), as the notice
      askWords: (request) => askWordsOf(request, { kind: w.t(`parts.request.kind.${request.kind}`), say: t, day: w.day }), // F-OO-204
      flow: f, // owr-s2-f3
    })
  // F-OO-204: Overview's card row (the shared card row's columns). F-CO-K2: the shared overview kit's GroupRow lays them out.
  // owr-s2-f3 (P waitingGroups row: words · "your turn" · ONE plain button): the row says when it is this reader's turn.
  return (
    <GroupRow age={<RowAge since={row.since} asOf={readOf(model.production)?.asOf ?? null} />} doors={<WaitingDoorView door={row.door} order={order} model={model} actions={actions} readOnly={readOnly} />}>
      {due ? `${words} · ${due}` : words}
      {mine && !readOnly ? (
        <>
          {' '}
          <Tag tone="info">{t('waits.yourTurn')}</Tag>
        </>
      ) : null}
    </GroupRow>
  )
}

/**
 * F-OO-204: how long a row waits — "15 d" (the parts' words), counted to the production read's own time; its exact day in the title
 * ("since 02/11/2026, 09:00"); no start known: "—". Shared by the card's request and Still to do rows (and Changes' rows).
 * F-CO-K2: the order's adapter over the shared overview kit's `RowAge` — this says the order's words, the kit draws the cell.
 */
export function RowAge({ since, asOf }: { since: string | null; asOf: string | null }) {
  const t = useT('orders')
  const w = useProductionWords()
  const locale = useLocale()
  const age = rowAgeOf(since, asOf)
  return <KitRowAge since={since} words={age ? w.say(age) : null} title={since && age ? t('changes.still.since', { when: formatDateTime(since, { locale }) }) : undefined} />
}

/**
 * The row's one door, in place: Answer… (the review window here), Open… (our counter-offer, the same window), Reply in the thread, the
 * yes, Lift…, or a tab ›; "Their turn" (words, no button) for what we asked the customer. F-OO-204: Read-only gets no door, only the
 * words. owr-s2-f3: P's doors — Open Production / Money / Files / Shipments, Open… a shipment, the page's windows (Send the design for
 * approval, Print and start the work…, Print again…, Ship…, Done — tell the worker…) — and none for who may not.
 */
export function WaitingDoorView({ door, order, model, actions, here, readOnly = false }: { door: WaitingDoor; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; here?: 'changes'; readOnly?: boolean }) {
  const t = useT('orders')
  const scoped = useScopedT('orders') // F-OP-116: a held phrase may name another catalogue
  const frame = useRecordFrame()
  const search = useSearchParams()?.toString() ?? ''
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  const tabLink = (tab: 'production' | 'money' | 'changes', anchor: string | null) => (
    <Button size="sm" variant="quiet" asChild>
      <TabLink href={`${tabHref(recordHref, tab, search)}${anchor ? `#${anchor}` : ''}`}>{t(`waiting.go.${tab}`)}</TabLink>
    </Button>
  )
  // owr-s2-f3 (P rec.js:498-526): P's doors — ONE plain button each ("Open Production", "Open Files" …), drawn only for who may.
  const f = useFlowWords()
  const acts = useContext(WaitActsContext)
  const openTab = (tab: 'production' | 'money' | 'files' | 'shipments' | 'lines', anchor: string | null, words: string) => (
    <Button size="sm" variant="secondary" asChild>
      <TabLink href={`${tabHref(recordHref, tab, search)}${anchor ? `#${anchor}` : ''}`}>{words}</TabLink>
    </Button>
  )
  // F-OO-204: what we asked the customer is theirs to answer — said on Overview's card (Changes lists it under "Waiting on the
  // customer", its state beside it). owr-buildc-ns3 (no-stops S3, lead 43's yes; P has no office door here): on rows 9 / 10 (the design,
  // a design proof, the changed order) who may override for customers also gets "Decide for <customer>…" — the ONE shared part (the
  // page's CustomerOverrideProvider reads the request, holds it with its reason, asks the code, the OWN_WORD warning, a second person).
  if (door.kind === 'their') {
    const decide = door.requestId && model.can.decideForCustomer && !readOnly ? <CustomerOverrideSlot source={{ requestId: door.requestId }} customer={order.party ? customerNameOf(order.party) : ''} layout="row" /> : null
    if (here === 'changes') return decide
    const theirs = <span className="fw-so-hint">{t('waiting.theirTurn')}</span>
    return decide ? (
      <>
        {theirs}
        {decide}
      </>
    ) : (
      theirs
    )
  }
  if (readOnly) return null
  switch (door.kind) {
    case 'answer':
      // The request as this page read it opens the ONE review window; not read (yet): Changes, where it is listed.
      // F-OP-301: on Changes itself no link back to it.
      // fx6 (walk 2, as Changes does): no button this reader may not use — who answers it, in words.
      if (door.request && !waitsForMe(door.request)) return <span className="fw-so-hint">{t(door.request.answeredIn === 'SALES' ? 'changesTab.who.sales' : 'changesTab.who.production')}</span>
      return door.request ? <AnswerDoor request={door.request} model={model} /> : here === 'changes' ? null : tabLink('changes', null)
    case 'reply':
      // This order's conversation at the message the problem was raised with, the box on Reply (the customer reads it).
      return (
        <Button size="sm" heldReason={frame?.compose ? null : t('waiting.noThread')} onClick={() => frame?.compose?.({ messageId: door.messageId, mode: 'reply' })}>
          {t('waiting.reply')}
        </Button>
      )
    case 'yes':
      return <YesDoorView door={yesDoorOf(door.task, model.busy)} onYes={actions?.yes} />
    case 'open': {
      // F-OO-204 (11-design §5.3): our open counter-offer opens the ONE review window on this page (`?open=`: our counter, and Decide
      // for <customer> for the one who may); it only opens, so it is never held for a right.
      const href = model.requestDoor?.hrefOf(door.requestId) ?? null
      if (!href) {
        return (
          <Button size="sm" heldReason={t('band.answerNone')}>
            {t('waiting.open')}
          </Button>
        )
      }
      return (
        <Button size="sm" asChild>
          <Link href={href} scroll={false}>
            {t('waiting.open')}
          </Link>
        </Button>
      )
    }
    case 'tab':
      // F-OO-204: a row's tab is Production or Money (what waits on the customer has its own door now), never the tab drawn on.
      return tabLink(door.tab, door.anchor)
    case 'refused':
      // F-OC-102 (L11): the revision they said no to — its row in Changes › What changed (Restore as before… lives there).
      return here === 'changes' ? (
        <Button size="sm" variant="quiet" asChild>
          <a href={`#change-${door.amendmentId}`}>{t('changesTab.open')}</a>
        </Button>
      ) : (
        tabLink('changes', `change-${door.amendmentId}`)
      )
    case 'lift': {
      // F-OP-116: the work-order row's own Lift (F-OP-114, one copy), on the row the production read gives; held with who does it.
      const row = (readOf(model.production)?.work?.workOrders ?? []).find((entry) => entry.id === door.workOrderId) ?? null
      const acts = model.workOrderActs ?? null
      const lift = row && acts ? (rowActsOf(row, acts.can).menu.find((entry) => entry.act === 'lift') ?? null) : null
      if (!row || !lift) return tabLink('production', 'holds')
      const held = lift.held ? scoped(lift.held.key, lift.held.params) : model.busy ? t('held.busy') : null
      return (
        <Button size="sm" heldReason={held} onClick={() => actions?.workOrderActs?.onAct?.(row, 'lift')}>
          {t('wo.liftPause')}
        </Button>
      )
    }
    // ---- owr-s2-f3: P's doors ----
    case 'go':
      return openTab(door.tab, door.anchor, t(`waits.door.${door.tab}`))
    case 'shipment':
      // P (rec.js:523 "Open…" the shipment): its row on Shipments, where its window opens.
      return openTab('shipments', rowAnchor('Shipment', door.shipmentId), t('waiting.open'))
    case 'act':
      if (door.act === 'sendDesign') return model.flow ? <SendDesignDoor design={model.flow.design} onSend={actions?.flow?.onSendDesign} bare /> : null
      if (!acts) return null
      return (
        <Button size="sm" variant="secondary" heldReason={model.busy ? t('held.busy') : null} onClick={() => acts.onAct(door.act as Exclude<WaitAct, 'sendDesign'>)}>
          {f(door.act === 'printAgain' ? 'production.printAgain' : `act.${door.act}`)}
        </Button>
      )
    case 'floorDone':
      return acts ? (
        <Button size="sm" variant="secondary" onClick={() => acts.onFloorDone(door.callId)}>
          {t('waits.door.floorDone')}
        </Button>
      ) : null
    case 'giveDesigner':
      return acts ? (
        <Button size="sm" variant="primary" heldReason={model.floorAsks?.busy ? f('owr.floorAsk.giving') : null} onClick={() => acts.onGiveDesigner?.(door.person)}>
          {f('owr.floorAsk.giveTo', { name: door.person.name })}
        </Button>
      ) : null
    case 'none':
      return null
    // N14: the header's window's own door for it.
    case 'wait':
      return model.page ? <WaitDoorButton wait={door.wait} side="office" doors={model.page.waits.doors} /> : null
  }
}
// ---- end F-OP-103
