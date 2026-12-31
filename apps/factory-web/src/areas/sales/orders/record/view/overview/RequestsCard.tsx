'use client'

import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { ArrowLeftRight, Clock } from 'lucide-react' // owb-of-lm2
import { Button } from '@nexus/ui/primitives' // owb-of-lm2
import { useFlowWords } from '../../flow-words' // owb-of-lm2
import { changesMineOf, mineRowOf } from '../../overview/model' // owb-of-lm2 · owr-s2-f3: a row's "your turn"
import type { Order } from '../../../api'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-37a: the ONE rule
import { readOnlyOnPage } from '../../../model' // F-OO-205: Read-only sees no moves (the band's own rule)
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { PartState } from '../OrderRecordView'
// F-OP-103: the ONE waiting list — each row with its one door. F-OO-204: the rows, their age and the ONE Still to do door.
import { RowAge, StillDoorView, WaitingRowItem } from '../RequestsSection'
import { orderNumberOf, readOf, type WaitingState } from '../../overview/model' // F-OP-301 (walk #1–#3): the ONE call of the waiting list (made by OverviewTab)
import type { StillRowOf } from '../../changes/model'
import { stillWordsOf } from '../../changes/waiting' // fx6 (walk 7)
import { said } from '../../../../../home/approvals/requests/model'
import { TEAM_WORDS, type ApplyTeam } from '@nexus/factory-domain/sales/change-requests/apply-plan'
import { useSearchParams } from 'next/navigation'
import { tabHref } from '../../../../../_shared/record-frame/address'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { CardInfo } from './FlowParts' // owr-s2-16: the card's ⓘ
import { WaitingGroupsPart } from '../../changes/view/WaitingSection' // owr-s2-waits (look L-4): the real page's card draws Changes' own rows
import { waitCountsOf } from '../../../../../../lib/order-waits/model' // N14
import { OverviewCard } from '../../../../../../lib/record-overview/Overview' // F-CO-K1: the card's frame is the shared overview kit's
// ---- F-CO-K2: the groups and their rows are the kit's parts (their look comes with them: the card has no stylesheet of its own) ----
import { Group, GroupRow, Groups } from '../../../../../../lib/record-overview/Overview'
import { FirstRead } from '../../../../../../lib/stand-still/FirstRead'
// ---- end F-CO-K2
// owr-s2-f3 (P rec.js:98 `WG.html`): the card draws EVERY row of the waiting list — no "N more on Changes ›" (the cap of 3 rows went).

/**
 * F-OO-100 (order overview lane: one file per card) — moved out of OverviewTab.tsx.
 *
 * O5 Requests & changes — F-OO-205 (11-design §5.2; review F15): a to-do list grouped by who waits, from the ONE waiting list (its
 * requests only: the holds are Where it is now's, the dates Next dates'):
 *
 *   Waiting on us · N            every row, each `words | age | door` (Answer…, Reply in the thread, the yes)
 *   Waiting on <customer> · N    every row (our counter-offer: Open…; what we asked: Their turn) — owr-s2-f3: no "N more"
 *   Still to do · N              P's rows (print, a lost page, how it ships, a shipment), then the accepted-change steps
 *
 * "Changes (N) ›" in the head is the Changes badge's own number. Nothing to answer: "No request or change waits", and where the
 * order's holds and dates are when it has some (never "Nothing waits" while one does). The foot's quiet line: "Told about changes:
 * N people" (F-SA-244's count, moved from People). Read-only sees the words and the ages, no door. No "Latest change" (Changes ›
 * History tells it).
 * F-CO-K2: the groups, each group and each row are the shared overview kit's `Groups`, `Group`, `GroupRow` (the order's age stays
 * RequestsSection's `RowAge`, its words over the kit's).
 */
export function RequestsCard({ order, model, actions, waiting }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; waiting: WaitingState }) {
  const t = useT('orders')
  const f = useFlowWords() // owb-of-lm2
  const search = useSearchParams()?.toString() ?? '' // F-OP-210: the tab links keep the dock's scope
  const changes = tabHref(`${model.prefix}/sales/orders/${order.id}`, 'changes', search)
  const customer = order.party ? customerNameOf(order.party) : '' // owr-s2-37a step 1: "Waiting on <short name>" (rec.js:528)
  // F-OP-301 (walk #3): while the production read is out the card says it reads (never "Nothing waits" before it); failed: so said.
  // What it says makes it many times as high: the dates and the facts under it come with it.
  if (waiting.status !== 'ready')
    return (
      <>
        <PartState problem={waiting.status === 'failed' ? waiting.problem : null} label={t('overview.requests.title')} onRetry={() => actions?.onRetryProduction?.()} />
        {waiting.status === 'failed' ? null : <FirstRead />}
      </>
    )
  const card = waiting.card
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  const asOf = readOf(model.production)?.asOf ?? null
  // F-SA-244 (P8, R2): how many office people were told about this order's changes (each once) — never who read anything.
  const told = model.told?.value && model.told.value.changes.length > 0 ? model.told.value.people : null
  const still = card.todo.length + card.still.length // owr-s2-f3: P's Still to do rows + the accepted-change steps
  const waits = model.page?.waits.rows ? waitCountsOf(model.page.waits.rows) : null // N14: the header's own number, in its words
  const mine = waits ? waits.forYou : changesMineOf(card)
  const number = orderNumberOf(waits, card) ?? 0 // N14: the Changes badge's own number (Still to do and Also open are no waits)
  const rowOf = (row: (typeof card.onUs)[number]) => <WaitingRowItem key={row.key} row={row} order={order} model={model} actions={actions} readOnly={readOnly} mine={mineRowOf(row)} />
  return (
    <OverviewCard
      className="fw-so-rq"
      title={t('overview.requests.title')}
      {...(model.flow
        ? {
            // owb-of-lm2 (LOOK MATCH; prototype rec.js "Asks & changes"): the tile (yellow: your turn · blue: something waits), the count,
            // the answer ("1 thing is your turn." · "Nothing waits.") and ONE door, All changes.
            icon: <ArrowLeftRight aria-hidden />,
            tone: mine > 0 ? ('yellow' as const) : number > 0 ? ('blue' as const) : ('slate' as const),
            count: number,
            answer: mine > 0 ? <b>{f(waits ? 'lm.asks.waitYou' : 'lm.asks.yours', { count: mine })}</b> : number > 0 ? null : f(still + card.also.length + (model.beforePrint?.rows.length ?? 0) > 0 ? 'lm.asks.noQuestion' : 'lm.asks.nothing'),
          }
        : {})}
      aside={
        model.flow ? (
          <>
            <Button size="sm" variant="secondary" asChild>
              <TabLink href={changes}>
                <Clock size={14} aria-hidden /> {f('lm.asks.all')}
              </TabLink>
            </Button>
            <CardInfo title={t('overview.requests.title')}>{f('owr.info.asks')}</CardInfo>
          </>
        ) : (
          <TabLink className="fw-so-link fw-so-hint" href={changes}>
            {t('requests.changesCount', { count: number })}
          </TabLink>
        )
      }
    >
      {card.nothing && model.flow ? null : card.nothing ? (
        <div className="fw-so-stack-tight">
          <p className="fw-so-hint">{t('overview.requests.nothing')}</p>
          {/* F-OO-205: the order's holds and dates are not requests — said where they are, so nothing reads as "nothing waits". */}
          {(waiting.holds.length > 0 || waiting.dates.length > 0) && (
            <p className="fw-so-hint">{[waiting.holds.length > 0 ? t('requests.seeHolds') : null, waiting.dates.length > 0 ? t('requests.seeDates') : null].filter(Boolean).join(' · ')}</p>
          )}
        </div>
      ) : model.flow ? (
        // owr-s2-waits (look L-4; P rec.js:98 the card draws `waitingGroups(door, o).html`, Changes' own rows): on the real page the same
        // groups and rows as Changes › Waiting — the heads in capitals with their count, each row a box with its ONE door, "your turn" on
        // ours; no age column. Read-only: the words, no door.
        <WaitingGroupsPart order={order} model={model} actions={actions} card={card} asOf={asOf} scope="overview" readOnly={readOnly} />
      ) : (
        <Groups>
          {card.onUs.length > 0 && <Group title={t('waiting.onUs', { count: card.onUs.length })}>{card.onUs.map(rowOf)}</Group>}
          {card.onCustomer.length > 0 && <Group title={t('waiting.onCustomer', { count: card.onCustomer.length, customer })}>{card.onCustomer.map(rowOf)}</Group>}
          {still > 0 && (
            <Group title={t('overview.requests.still', { count: still })}>
              {card.todo.map(rowOf)}
              {card.still.map((row, index) => (
                <StillItem key={`${row.kind}:${row.ref?.id ?? index}`} row={row} order={order} model={model} actions={actions} asOf={asOf} readOnly={readOnly} />
              ))}
            </Group>
          )}
          {card.also.length > 0 && <Group title={f('owr.waiting.also')}>{card.also.map((row) => <WaitingRowItem key={row.key} row={row} order={order} model={model} actions={actions} readOnly={readOnly} />)}</Group>}
        </Groups>
      )}
      {told !== null && <p className="fw-so-hint fw-so-rq-foot">{t('told.aboutChanges', { count: told })}</p>}
    </OverviewCard>
  )
}

/**
 * A Still to do row on the card: the step and who does it, its age, its door (the ONE StillDoorView, held in its own words). The
 * state pill is Changes' own: the held words already say whose turn it is.
 */
function StillItem({ row, order, model, actions, asOf, readOnly }: { row: StillRowOf; order: Order; model: OrderRecordModel; actions?: OrderRecordActions; asOf: string | null; readOnly: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  const team = TEAM_WORDS[row.waitingOn as ApplyTeam]
  // F-CO-K2: the kit's GroupRow — the words in one span, the age, the doors cell (empty for Read-only).
  return (
    <GroupRow age={<RowAge since={row.since} asOf={asOf} />} doors={readOnly ? null : <StillDoorView row={row} order={order} model={model} actions={actions} />}>
      {stillWordsOf(row, model.orderChanges?.list?.value, order.lines, t, locale) /* fx6 (walk 7): the ONE sentence, as Changes */}
      {team && row.kind !== 'WORK_ORDER_CHANGE' ? <span className="fw-so-hint">{` · ${said(team, locale)}`}</span> : null}
    </GroupRow>
  )
}
