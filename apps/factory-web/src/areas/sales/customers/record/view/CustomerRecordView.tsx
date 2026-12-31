'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react' // owr-b-5a: New order's plus (the design's); owr-s2-29: the tabs' marks are toned counts (NeedTabLabel)
import { Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../../record-panels/i18n'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { Party } from '../../../../parties/_shared/api'
import { countryName, partyName, recordTabs, sideHref, SIDES, type PartyRecordModel, type RecordTab } from '../../../../parties/_shared/model'
import { shownTab } from '../../../../parties/_shared/model' // F-CQ-301 (P0-B2)
import { PartyRecordGate, projectsLineOf, usePartyBand, type PartyRecordActions } from '../../../../parties/_shared/view/PartyRecordView'
import { PartyDialogs, PartyNotices, ShowThreadOnArrival } from '../../../../parties/_shared/view/cards' // F-CA-119: the contacts and addresses cards stay the supplier's
import { PartiesMessages } from '../../../../parties/_shared/view/parts'
import { RecordFrame, type RecordBand } from '../../../../_shared/record-frame/RecordFrame'
import { rightRef } from '../../../../../lib/i18n/rights' // F-SA-271
import { CUSTOMER_MONEY_NAMESPACE } from '../../money/model'
// ---- owr-s2-39b step 5 (look round 7 C-O10d; the Owner's D12 rule): the Terms tab's head acts as lines of the band's ONE More
import { TERMS_TAB_NAMESPACES } from '../terms/model'
import type { TermsTabActions, TermsTabModel } from '../terms/tab'
import { useTermsSay } from './terms/say'
import { termsMoreLines } from './terms/terms-more'
// ---- end owr-s2-39b
import { OverviewNotices } from './overview/Notices' // F-CO-103: the Overview's notices (no Blocked / Archived banner on that tab)
// ---- owr-b-5a (plan § 3 D12, sample band 1; R2 § 3 F2; prototype rec.js custBand): the design band's picture and ONE status
import { CustomerLetter, CustomerNeedChips, CustomerStatus, NeedTabLabel, type TabNeedTone } from './CustomerBandParts'
import { customerBandStatusOf, needChipsOf, type CustomerNeeds } from '../band-status'
// ---- end owr-b-5a

/**
 * SCR-033 Customer record (design sales.customers "records: Customer"; F-SA-270, sales page plan N5, picks P10, R5): the customer's
 * own view, split from the supplier's (areas/parties/_shared/view/PartyRecordView.tsx draws the supplier's record, unchanged). The
 * record's reads and writes are the shared hook's (usePartyRecord); the band, the notices, the cards and the dialogs are the shared
 * ones (PartyRecordView's usePartyBand and PartyRecordGate, ./cards). On RecordFrame with the customer's thread docked (B-TH-260).
 * The Money tab's numbers come from `money` (B-W2a-81). F-CT-538 (ct-w2 W2.4): Terms & requirements is the container's tab
 * (`termsTab`); the old Commercial terms card (`terms`) and the depth slot (`depth`) went with their parts.
 * F-CO-103 (customer page › Overview): the Overview is its own tab body, built by the container from the shared overview kit's
 * parts (`overviewTab`: ./overview/CustomerOverviewView.tsx) — as Work and Quotes & incoming are; on that tab the thread docks a
 * third and the notice area leaves the Blocked / Archived banner to the tab's headline and first strip.
 * Fetches nothing: areas/sales/customers/record/CustomerRecord.tsx reads and writes; a design case passes made-up models.
 */
export function CustomerRecordView({
  model,
  actions,
  thread,
  overviewTab, // F-CO-103
  portal,
  saysPaid, // owr-s2-32 step 3b
  onAddTask,
  taskDialog,
  peopleTab, // F-CA-119
  peopleBadge, // F-CA-119
  peopleNotice, // F-CA-119
  work,
  workCount,
  quotesIncoming,
  threadButton,
  onNewOrder,
  onImport,
  priceDiffer, // F-CP-141
  quotesBadge, // F-CQ-302
  quotesTabNote, // F-CQ-306
  numbersCome,
  moneyTab, // F-CM-104
  moneyTabNote, // F-CM-104
  termsTab, // F-CT-406
  termsNotice, // F-CT-406
  onHold, // owr-b-5a
  needs, // owr-b-5a
  onPutOnHold, // owr-s2-20
  workTools, // owr-s2-34
  termsMore, // owr-s2-39b
}: {
  model: PartyRecordModel
  actions?: PartyRecordActions
  /** B-TH-260: the customer's docked thread (a design case's; the page mounts OfficeRecordThread). */
  thread?: ReactNode
  /**
   * F-CO-103: the Overview tab (the customer's standing, the bigger picture, People, Next dates, Requests & changes, Linked records,
   * Customer facts with the custom fields beside them — drawn by the container or a design case from the shared overview kit).
   */
  overviewTab?: ReactNode
  /** B-W2b-180: Portal access (`?tab=portal`). */
  portal?: ReactNode
  /**
   * owr-s2-32 step 3b (look r3b / C-O9; prototype rec.js:59 the Money tab's count): the customer's "I paid" notices still open (the
   * board's count) — the Money tab's ONE count, yellow ("The customer says it paid"); none or not read: no count.
   */
  saysPaid?: number | null
  /** F-SA-271: the band's ⋯ "Add task for <customer>…" (the record's New task dialog, drawn by the container). */
  onAddTask?: () => void
  taskDialog?: ReactNode
  // F-CA-119 (customer page › People & addresses, lane ca-; 13-backend §5.4; Z4, Z15): the tab (drawn by the container or a design case),
  // its count (the addresses waiting for our check; null: none) and its notices in the record's ONE notice area.
  peopleTab?: ReactNode
  peopleBadge?: { readonly count: number | null | undefined; readonly attention: boolean } | null // owr-s2-32 step 3: count = the people
  peopleNotice?: ReactNode
  // F-CA-119: end
  /** F-SA-276: the Work tab (the waiting strip and the Orders sheet locked to the customer, drawn by the container). */
  work?: ReactNode
  /** F-SA-276: the Work tab's count — what waits on us (requests to answer + replies waiting on us); null while read. */
  workCount?: { readonly count: number | null; readonly attention: boolean } | null
  /** F-SA-277: Quotes & incoming (the customer's quotes, then its incoming requests: each its own list, drawn by the container). */
  quotesIncoming?: ReactNode
  /** F-SA-279: below 1280 px the band's button names the record the dock holds ("Thread · SO-…"); null: "Thread". */
  threadButton?: string | null
  /** F-CP-104: the band's New order and ⋯ Import orders for <customer>… open on this page (the container asks the Work sheet); absent: the old doors. */
  onNewOrder?: () => void
  onImport?: () => void
  /** F-CP-141: how many of the customer's orders read Not equal (a price holder's only; null: none read, or no price grain). */
  priceDiffer?: number | null
  /** F-CQ-302 (13-backend R13; 10-design §2.5): Quotes & incoming's badge — what waits on us there (To answer + Accepted, order waits),
   *  from the page's ONE count read, marked when > 0; null while it is read; absent: the old count of the newest quotes. */
  quotesBadge?: { readonly count: number | null; readonly attention: boolean } | null
  /** F-CQ-306 (cq fx3 W2-1b): the reader asked for Quotes & incoming, a tab it may not open: the Work tab shows, with one line why. */
  quotesTabNote?: boolean
  /** The numbers on the tabs are still read for the first time: their place is there. */
  numbersCome?: boolean
  /** F-CM-104 (cm-w1 W1.4): the Money tab (the answer line, Balance, To collect…, drawn by the container or a design case). */
  moneyTab?: ReactNode
  /** F-CM-104 (Z27): the reader asked for Money, a tab it may not open: the Work tab shows, with one line why. */
  moneyTabNote?: boolean
  // F-CT-406 (customer page › Terms & requirements, lane ct-; 13-backend §6.4): the tab (drawn by the container or a design case) and its
  // notices in the record's ONE notice area.
  termsTab?: ReactNode
  termsNotice?: ReactNode
  // F-CT-406: end
  /** owr-b-5a (D12 sample band 1): a hold is in force (the band's ONE status says On hold); null or absent: not read — the customer's own state. */
  onHold?: boolean | null
  /** owr-b-5a (prototype rec.js needChips): what waits, as the band's chips after the status (to confirm · asks · late); null: none read. */
  needs?: CustomerNeeds | null
  /**
   * owr-s2-20 (the Owner, 2026-11-30 "One hold"): the band's More actions line "Put on hold…" opens the Terms tab's ONE hold window (the
   * container mounts it once); absent: the reader may not put this customer on hold (no line). Hidden while a hold is in force.
   */
  onPutOnHold?: () => void
  /**
   * owr-s2-34 (look round 5, C-O10a; the Owner's D12 rule): on the Work tab the band's More actions line "Search, sort and views" opens the
   * sheet's search, Sort, Views, Export and Work · Money (no place in the design's bar); ticked while open, held while a search is on.
   * null or absent: no line (another tab, or no Work tab).
   */
  workTools?: { readonly open: boolean; readonly held: boolean; readonly onToggle: () => void } | null
  /**
   * owr-s2-39b step 5 (look round 7 C-O10d; the Owner's D12 rule): on the Terms tab, its model and acts — what Hold's and Commercial terms'
   * heads held (their ⋯, Change terms…, Change delivery…) are lines of the band's ONE More actions menu. null or absent: no lines.
   */
  termsMore?: { readonly model: TermsTabModel; readonly actions?: TermsTabActions | undefined } | null
}) {
  return (
    <WithMessages namespaces={[CUSTOMER_MONEY_NAMESPACE, ...TERMS_TAB_NAMESPACES /* owr-s2-39b: the Terms lines' words */]}>
      <PartiesMessages>
        <Customer model={{ ...model, side: 'customers' }} numbersCome={numbersCome === true} actions={actions} thread={thread} overviewTab={overviewTab /* F-CO-103 */} portal={portal} saysPaid={saysPaid ?? null /* owr-s2-32 step 3b */} onAddTask={onAddTask} taskDialog={taskDialog} peopleTab={peopleTab /* F-CA-119 */} peopleBadge={peopleBadge /* F-CA-119 */} peopleNotice={peopleNotice /* F-CA-119 */} work={work} workCount={workCount} quotesIncoming={quotesIncoming} threadButton={threadButton ?? null} onNewOrder={onNewOrder} onImport={onImport} priceDiffer={priceDiffer ?? null /* F-CP-141 */} quotesBadge={quotesBadge /* F-CQ-302 */} quotesTabNote={quotesTabNote /* F-CQ-306 */} moneyTab={moneyTab /* F-CM-104 */} moneyTabNote={moneyTabNote /* F-CM-104 */} termsTab={termsTab /* F-CT-406 */} termsNotice={termsNotice /* F-CT-406 */} onHold={onHold ?? null /* owr-b-5a */} needs={needs ?? null /* owr-b-5a */} onPutOnHold={onPutOnHold /* owr-s2-20 */} workTools={workTools ?? null /* owr-s2-34 */} termsMore={termsMore ?? null /* owr-s2-39b */} />
      </PartiesMessages>
    </WithMessages>
  )
}

interface CustomerProps {
  model: PartyRecordModel
  actions?: PartyRecordActions | undefined
  thread?: ReactNode
  overviewTab?: ReactNode // F-CO-103
  portal?: ReactNode
  saysPaid: number | null // owr-s2-32 step 3b
  onAddTask?: (() => void) | undefined
  taskDialog?: ReactNode
  peopleTab?: ReactNode // F-CA-119
  peopleBadge?: { readonly count: number | null | undefined; readonly attention: boolean } | null | undefined // F-CA-119; owr-s2-32 step 3: count = the people
  peopleNotice?: ReactNode // F-CA-119
  work?: ReactNode // F-SA-276
  workCount?: { readonly count: number | null; readonly attention: boolean } | null | undefined
  quotesIncoming?: ReactNode // F-SA-277
  threadButton?: string | null // F-SA-279
  onNewOrder?: (() => void) | undefined // F-CP-104
  onImport?: (() => void) | undefined // F-CP-104
  priceDiffer?: number | null // F-CP-141
  quotesBadge?: { readonly count: number | null; readonly attention: boolean } | null | undefined // F-CQ-302
  numbersCome?: boolean
  quotesTabNote?: boolean // F-CQ-306: the reader asked for Quotes & incoming, a tab it may not open (the page shows Work)
  moneyTab?: ReactNode // F-CM-104
  moneyTabNote?: boolean // F-CM-104 (Z27)
  termsTab?: ReactNode // F-CT-406
  termsNotice?: ReactNode // F-CT-406
  onHold?: boolean | null // owr-b-5a
  needs?: CustomerNeeds | null // owr-b-5a
  onPutOnHold?: (() => void) | undefined // owr-s2-20
  workTools?: { readonly open: boolean; readonly held: boolean; readonly onToggle: () => void } | null // owr-s2-34
  termsMore?: { readonly model: TermsTabModel; readonly actions?: TermsTabActions | undefined } | null // owr-s2-39b
}

function Customer(props: CustomerProps) {
  return (
    <PartyRecordGate model={props.model} actions={props.actions}>
      {(party) => <CustomerBody {...props} party={party} />}
    </PartyRecordGate>
  )
}

/** F-SA-271: the band's ⋯ lines of the customer (after Start a project), each held with why. */
// F-CP-104: + Import orders for <customer>… opens the sheet's import on this page (onImport), held without orders.manage.
// owr-s2-34 (look round 5, C-O10a): + "Search, sort and views" first among the orders' lines while the Work tab shows (`workTools`).
// owr-s2-39b step 5 (look round 7 C-O10d; D12): + the Terms tab's lines last, under a rule, while the Terms tab shows (`terms`).
function customerMore(model: PartyRecordModel, party: Party, t: ReturnType<typeof useT>, onAddTask?: () => void, onImport?: () => void, workTools?: CustomerProps['workTools'], terms: readonly MenuItemDef[] = []): MenuItemDef[] {
  const can = model.can
  const name = partyName(party)
  const id = encodeURIComponent(party.id)
  return [
    // owr-b-5a (D12 sample band 1): the band's details line left the design band — its door "Projects (n)" (the open ones counted, all of
    // them behind the link, B-TH-260) is the ⋯ line after Start a project….
    ...projectsLineOf(model, party, t), // owr-b-5b: ONE builder for both records (parties/_shared)
    { id: 'task', label: t('customers.band.addTask', { customer: name }), onSelect: () => onAddTask?.(), disabled: !can.tasks || !onAddTask, description: can.tasks ? undefined : t('held.right', { right: rightRef('tasks.manage') }) },
    ...(can.orders
      ? [
          // owr-s2-34: the Work sheet's tools (search, Sort, Views, Export, Work · Money) — the design's bar has no place for them.
          ...(workTools ? [{ id: 'workTools', label: t('customers.work.tools'), checked: workTools.open, onSelect: workTools.onToggle, ...(workTools.held ? { disabled: true, description: t('customers.work.toolsHeld') } : {}) }] : []),
          onImport
            ? { id: 'import', label: t('customers.band.importOrders', { customer: name }), onSelect: onImport, disabled: !can.ordersManage, description: can.ordersManage ? undefined : t('held.right', { right: rightRef('orders.manage') }) } // F-CP-104: in place
            : // Video fix PR-1 (O2): the import lives in the customer's Work tab (its sheet opens it on `import=1`); the Orders sheet has none.
              { id: 'import', label: t('customers.band.importOrders', { customer: name }), href: can.ordersManage ? `${model.prefix}/sales/customers/${id}?tab=work&import=1` : undefined, disabled: !can.ordersManage, description: can.ordersManage ? undefined : t('held.right', { right: rightRef('orders.manage') }) },
          { id: 'orders', label: t('customers.openSheet'), href: `${model.prefix}/sales/orders?party=${id}&rows=all` },
        ]
      : []),
    ...(can.workorders ? [{ id: 'workorders', label: t('customers.band.workOrders', { customer: name }), href: `${model.prefix}/production/work-orders?party=${id}` }] : []),
    ...(terms.length > 0 ? [{ id: 'terms-sep', separator: true }, ...terms] : []),
  ]
}

// ---- F-CQ-306 (cq fx3 W2-1b): the one line that says why the Work tab shows instead of Quotes & incoming (before-order's words).
function QuotesTabNote() {
  return (
    <WithMessages namespaces={['before-order']}>
      <QuotesTabNoteLine />
    </WithMessages>
  )
}
function QuotesTabNoteLine() {
  const b = useT('before-order')
  return (
    <p className="fw-cw-line" role="status">
      {b('note.noTab')}
    </p>
  )
}
// ---- end F-CQ-306

// ---- F-CM-104 (cm-w1 W1.4; Z27): the one line that says why the Work tab shows instead of Money (the Quotes line's pattern).
function MoneyTabNote() {
  const t = useT(CUSTOMER_MONEY_NAMESPACE)
  return (
    <p className="fw-cw-line" role="status">
      {t('cm.note.noTab')}
    </p>
  )
}
// ---- end F-CM-104

/** F-SA-271: an old address that asked for a part of a tab (Requirements) opens at it, once. */
function ScrollOnArrival({ id }: { id: string }) {
  useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
    // Once, on arrival.
  }, [])
  return null
}

/** The tabs that say a number. */
const NUMBERED: ReadonlySet<RecordTab> = new Set<RecordTab>(['people', 'work', 'quotes'])

function CustomerBody({ model, party, numbersCome, actions, thread, overviewTab /* F-CO-103 */, portal, onAddTask, taskDialog, saysPaid /* owr-s2-32 step 3b */, peopleTab, peopleBadge, peopleNotice /* F-CA-119 */, work, workCount, quotesIncoming, threadButton /* F-SA-279 */, onNewOrder, onImport /* F-CP-104 */, quotesBadge /* F-CQ-302 */, quotesTabNote /* F-CQ-306 */, moneyTab /* F-CM-104 */, moneyTabNote /* F-CM-104 */, termsTab, termsNotice /* F-CT-406 */, onHold /* owr-b-5a */, needs /* owr-b-5a */, onPutOnHold /* owr-s2-20 */, workTools /* owr-s2-34 */, termsMore /* owr-s2-39b */ }: CustomerProps & { party: Party }) {
  const t = useT('parties')
  const termsSay = useTermsSay() // owr-s2-39b step 5: the Terms lines' words (the tab's own sayer)
  const locale = useLocale() // owr-b-5a: the band's country in words
  const side = model.side
  const config = SIDES[side]
  const can = model.can
  const tabs = recordTabs(config, can)
  // F-SA-271: no tab asked (or one the reader may not see): the first tab the reader sees.
  // ---- F-CQ-301 (P0-B2): the same pure rule as the page's container (its slots are built for this tab).
  const tab: RecordTab = shownTab(tabs, model.tab)
  // ---- end F-CQ-301
  const recordPath = sideHref(model.prefix, config, `/${encodeURIComponent(party.id)}`)
  // F-SA-277: Quotes & incoming counts the customer's quotes (the record's newest quotes, when all were read).
  // ---- F-CQ-302: with the page's count read, what waits on us there (To answer + Accepted, order waits), marked when > 0.
  const quotesCount = quotesBadge !== undefined ? (quotesBadge?.count ?? null) : model.quotes.items && !model.quotes.more ? model.quotes.items.length : null
  // ---- end F-CQ-302
  // owr-s2-32 step 3b (look r3b / C-O9; prototype rec.js:59): Money counts ONLY "the customer says it paid" — its open "I paid" notices,
  // yellow; none: no count (the design draws no other count on Money; F-CM-104's late count went — the tab itself says what is late).
  const moneyCount = saysPaid !== null && saysPaid > 0 ? saysPaid : undefined
  // owr-s2-29 (look round 3, C-O9 tabs; prototype rec.js:187 custTabsOf + :22 recTabs): a count that NEEDS you is a chip of the design's tone
  // after the words (Work red "Late or a problem", Incoming & price asks blue "Your turn", People & addresses yellow), Terms & requirements a
  // red dot while the customer is on hold; no small icon before the words any more. A count that needs nothing stays the DS grey pill.
  // Work counts the orders in work (owr-s2-29; use-customer-work workAttention), red when one is late.
  // owr-s2-32 step 3 (look C-O9 / C-O12; prototype rec.js:187 "People & addresses 7"): People counts its people (the customer's and the
  // factory's, as the tab's answer line); F-CA-119 (Z4): the yellow mark while an address waits for our check.
  // F-CQ-302: Incoming & price asks counts what waits on us there.
  const countOf = (id: RecordTab): number | null | undefined => (id === 'people' ? (peopleBadge?.count ?? undefined) : id === 'work' ? (workCount?.count ?? null) : id === 'quotes' ? quotesCount : id === 'money' ? moneyCount : undefined)
  const needOf = (id: RecordTab): { readonly tone: TabNeedTone; readonly tip: string } | null =>
    id === 'work' && workCount?.attention
      ? { tone: 'red', tip: t('customers.tabNeed.late') }
      : id === 'quotes' && quotesBadge?.attention
        ? { tone: 'blue', tip: t('customers.tabNeed.yourTurn') }
        : id === 'people' && peopleBadge?.attention
          ? { tone: 'yellow', tip: t('customers.tabNeed.check') }
          : id === 'terms' && onHold === true
            ? { tone: 'red', tip: t('customers.tabNeed.onHold') }
            : id === 'money' && moneyCount !== undefined
              ? { tone: 'yellow', tip: t('customers.tabNeed.saysPaid') } // owr-s2-32 step 3b
              : null
  const tabItems: TabItem[] = tabs.map((id) => {
    const label = t(`${side}.tab.${id}`)
    const count = countOf(id)
    const need = needOf(id)
    return {
      id,
      href: `${recordPath}?tab=${id}`,
      ...(need
        ? { label: <NeedTabLabel label={label} count={count ?? null} tone={need.tone} tip={need.tip} /> }
        : numbersCome && count == null && NUMBERED.has(id)
          ? { label: <>{label}<span className="nds-tab-count" style={{ visibility: 'hidden' }} aria-hidden>0</span></> }
          : { label, count }),
    }
  })
  // F-SA-271: the primary — Activate a prospect, New order for an active customer (orders.manage), none when blocked or archived;
  // Check VIES goes into ⋯ (and stays in Terms › VIES).
  // F-CP-104 (C2a): New order opens the New order window on this page, the customer held (no Change), no trip to Sales › Orders.
  // owr-b-5a (the base lead's Decide 2 a; prototype rec.js custBand `maySell() && !held`): no New order while a hold is in force.
  const primary =
    party.status === 'ACTIVE' && onHold === true ? null : party.status === 'ACTIVE' ? (
      can.ordersManage ? (
        onNewOrder ? (
          <Button size="sm" variant="primary" onClick={onNewOrder}>
            <Plus size={14} aria-hidden /> {t('customers.band.newOrder')}
          </Button>
        ) : (
          <Button size="sm" variant="primary" asChild>
            <Link href={`${model.prefix}/sales/orders?party=${encodeURIComponent(party.id)}&new=1`}>
              <Plus size={14} aria-hidden /> {t('customers.band.newOrder')}
            </Link>
          </Button>
        )
      ) : (
        <Button size="sm" variant="primary" heldReason={t('held.right', { right: rightRef('orders.manage') })}>
          <Plus size={14} aria-hidden /> {t('customers.band.newOrder')}
        </Button>
      )
    ) : party.status === 'PROSPECT' ? undefined : null
  // ---- owr-s2-20 (the Owner, 2026-11-30 "One hold"; prototype rec.js:476 `ohold`, no window while held): the ⋯'s first line opens the Terms
  // tab's ONE hold window — for who may put on hold (the container's), while no hold is in force; held in words for an archived customer.
  // No Block line for a customer any more (one already blocked keeps Unblock: a way out).
  const archived = party.status === 'ARCHIVED'
  const holdLine: MenuItemDef | null = onPutOnHold && onHold !== true ? { id: 'hold', label: t('customers.band.putOnHold'), onSelect: onPutOnHold, disabled: archived, description: archived ? t('held.archived') : undefined } : null
  const { band: shared } = usePartyBand(model, party, actions, { primary, viesInMore: true, block: false, ...(holdLine ? { hold: holdLine } : {}), more: customerMore(model, party, t, onAddTask, onImport /* F-CP-104 */, workTools /* owr-s2-34 */, termsMore ? termsMoreLines(termsMore.model, termsMore.actions, termsSay) : [] /* owr-s2-39b */) })
  // ---- end owr-s2-20
  // ---- owr-b-5a (plan § 3 D12, sample band 1; R2 § 3 F2; prototype rec.js custBand + ui.js bandHTML): the design band — ‹ Customers ·
  // the customer's letter · its name · "CODE · Country" · ONE status (On hold / Active; the record's other states in their own word) ·
  // the need chips (to confirm · asks · late) · Chat (the design draws it on the customer: `chatInBand`) · ONE main (New order, none while
  // on hold; a prospect's Activate) · ⋯ with every other act of
  // the shared band (Check VIES, Put on hold… — owr-s2-20, in Block's place —, Unblock of one already blocked, Archive / Reactivate,
  // Start a project…, Projects (n), the customer's own lines, Copy code), the shell's Print INSIDE it and the Keyboard line. The details line left the band: the code and country are its words, the
  // tax mode, roles and VIES live on Terms & requirements and the Overview's facts, Projects (n) is a ⋯ line, no Live (W12: only the
  // shell's "updates paused" notice). The states before the read keep the shared gate's band (PartyRecordGate, both records).
  const band: RecordBand = {
    back: shared.back,
    title: shared.title,
    picture: <CustomerLetter name={partyName(party)} />,
    ref: `${party.code} · ${countryName(party.country, locale)}`,
    status: <CustomerStatus status={customerBandStatusOf(party.status, onHold ?? null)} />,
    // owr-b-5a (Decide 2 b; prototype rec.js needChips): what waits, as tags after the ONE status — only when something waits.
    ...(needChipsOf(needs).length > 0 ? { meta: <CustomerNeedChips needs={needs} /> } : {}),
    ...(shared.primary !== undefined ? { primary: shared.primary } : {}),
    ...(shared.more ? { more: shared.more } : {}),
    ...(shared.moreLabel !== undefined ? { moreLabel: shared.moreLabel } : {}),
    ...(shared.keys ? { keys: shared.keys } : {}),
    design: true,
    chatInBand: true,
  }
  // ---- end owr-b-5a

  return (
    <>
      <RecordFrame
        recordType="Party"
        record={{ type: 'Party', id: party.id } /* F-OP-212: every ask that names no record is this customer's */}
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabelOf', { name: partyName(party) })}
        thread={thread ?? null}
        band={band}
        // F-SA-279 (11-customer-page §2.5, P11): Work's dock a third at every width, every other tab 40 %; a width the person picks is
        // kept for that tab, "hidden" for every customer (the record type is Party, even while the dock shows an order).
        // F-CQ-301 (10-design §1.2, L17): Quotes & incoming docks a third too (its body 863 px at 1440, as Work's).
        // F-CO-103 (customer Overview plan §6.1; lead settle S13): the Overview a third too (its tab 865 px at 1440, the room the
        // order's Overview has) — written for the Overview ONLY: Money, People, Terms and Portal stay 40 %.
        // F-CM-104 (customer Money plan D2, the Owner's pick): Money a third too (865 px at 1440, the order's Money room); People, Terms
        // and Portal stay 40 %.
        // F-CA-119 (customer People plan D2, the Owner's pick 2026-11-24): People a third too (865 px at 1440); Terms and Portal stay 40 %.
        // F-CT-406 (customer Terms plan D3, the Owner's pick 2026-11-24): Terms a third too (865 px at 1440); Portal stays 40 %.
        defaultWidth={tab === 'work' || tab === 'quotes' || tab === 'overview' || tab === 'money' || tab === 'people' || tab === 'terms' ? 'third' : undefined}
        dockTab={tab}
        threadButton={threadButton ?? null}
      >
        <div className="fw-pty">
          {model.threadOnArrival && <ShowThreadOnArrival />}
          {model.anchorOnArrival && <ScrollOnArrival id={model.anchorOnArrival} />}
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabItems} active={tab} size="sm" overflow="scroll" />
          {/* F-CO-103 (plan §6.7): on the Overview the headline and the first strip say Blocked / Archived — its notice area keeps the
              receipt, "someone else changed" and "You can view, not change"; every other tab keeps the shared notice area whole. */}
          {/* F-CA-119 (Z15): People's own notices (an address checked, a portal act) in the same ONE notice area. */}
          {/* F-CT-406 (Z5): Terms' own notices (a window saved, a hold placed or released, a requirement's act) there too. */}
          {tab === 'overview' ? <OverviewNotices model={model} party={party} actions={actions} /> : <PartyNotices model={model} party={party} actions={actions} first={tab === 'people' ? peopleNotice : null}>{tab === 'terms' ? termsNotice : null}</PartyNotices>}

          {/* F-SA-276: Work — the waiting strip and the Orders sheet locked to the customer (no tabs inside the tab, R5). */}
          {/* F-CQ-306 (cq fx3 W2-1b; 10-design §10): asked for Quotes & incoming without its right, the page shows Work and says why once. */}
          {tab === 'work' && quotesTabNote && <QuotesTabNote />}
          {/* F-CM-104 (Z27): asked for Money without its right, the page shows Work and says why once. */}
          {tab === 'work' && moneyTabNote && <MoneyTabNote />}
          {tab === 'work' && work}
          {/* F-SA-277: Quotes & incoming — two lists stacked (Quotes, then Incoming requests), each its own list locked to the customer. */}
          {tab === 'quotes' && quotesIncoming}
          {/* F-CO-103: the Overview — the container's tab (the shared overview kit's parts; the custom fields are its last pair's). */}
          {tab === 'overview' && overviewTab}
          {/* F-CM-104 (cm-w1 W1.4): Money — the answer line, Balance, To collect… (the container's tab, cu/record/money/CustomerMoney.tsx). */}
          {tab === 'money' && moneyTab}
          {/* F-CA-119 (customer page › People & addresses, lane ca-): the container's tab — the answer line, People, Addresses (and, until
              ca-w2, today's riders / profiles and personal-data cards under them): cu/record/view/people/PeopleTab.tsx. */}
          {tab === 'people' && peopleTab}
          {/* F-CT-406 / F-CT-518 (customer page › Terms & requirements, lane ct-; 10-design §1, §7): the tab — the answer line, Hold (always
              first), Commercial terms, Requirements, Tax identity & e-invoice (the container's: cu/record/view/terms/TermsTab.tsx). */}
          {tab === 'terms' && termsTab}
          {/* B-W2b-180: Portal settings (areas/sales/customers/portal; a refused invite keeps its real reason). */}
          {tab === 'portal' && portal}
        </div>
      </RecordFrame>
      <PartyDialogs model={model} party={party} actions={actions} />
      {taskDialog}
    </>
  )
}
