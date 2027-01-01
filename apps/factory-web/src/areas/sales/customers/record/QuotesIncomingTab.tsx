'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { WithMessages } from '../../../../record-panels/i18n'
import { useListsHere } from '../../../../lib/i18n/lists'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useFirstReads } from '../../../../lib/stand-still/FirstRead'
import { formatDate } from '../../../../lib/i18n/format'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { getPortalAccess } from '../../../admin/users/partners/api' // cq fx5 W3-2: the customer's portal, read once for Reply's hold
import { portalStateOf, type PortalState } from '../../orders/list/reply-many' // cq fx5 W3-2
import { companyPrefix } from '../../../../lib/session/session'
import { ScopedListTools } from '../../_shared/scoped-list-tools/ScopedListTools'
import { QUOTES_LIST_KEY, QUOTES_PATH, useQuotesList, type QuotesListHost } from '../../quotes/list/use-quotes-list'
import { NewQuoteDialog, QuotesListView } from '../../quotes/list/view/QuotesListView'
import { INQUIRIES_LIST_KEY, rowPageHref, useInquiriesList, type InquiriesListHost } from '../../inquiries/use-inquiries-list'
import { InquiriesView } from '../../inquiries/view/InquiriesView'
import { NewRequestDialog } from '../../inquiries/view/NewRequestDialog'
import { InquiriesMessages } from '../../inquiries/parts'
import { HOME_ADDRESS, PAGE_PATH, THREAD_TYPE, type ListAddress } from '../../inquiries/model'
// ---- F-CQ-101 / F-CQ-104 (customer page › Quotes & incoming): the band, its doors, the sections' states, the tab's own room
import { bandOf, emptyTab, INQUIRIES_LAYOUT_KEY, QUOTES_LAYOUT_KEY, sectionReads, sectionStateIn, TAB_KINDS, type Band, type SectionState } from './quotes-tab/band'
import { useQuotesTab, type QuotesTab } from './quotes-tab/use-quotes-tab'
import type { PageCounts } from './quotes-tab/use-before-order-counts' // F-CQ-302
import { incomingLinksOf, quoteLinksOf } from './quotes-tab/links' // F-CQ-305: the dock's door line
import { INCOMING_LIST_WORDS, QUOTES_LIST_WORDS } from './quotes-tab/words'
import { BEFORE_ORDER_NS } from './quotes-tab/view/BeforeOrderBand'
import { NAMESPACE as SHEET_NS } from '../../orders/list/sheet/model'
// cq T: the tab's own parts, pure (the live tab and the design gallery draw the same ones)
import { DraftsFrame, QuotesTabFrame, SectionFoot, TabSection } from './quotes-tab/view/QuotesTabParts'
import './quotes-tab/quotes-tab.css'
// ---- F-CQ-205: the section "Customer is writing" — the customer's portal drafts, read only (the Work tab's own parts, mounted here)
import { pictureReader } from '../../../../lib/record-picture/api'
import { useCustomerDrafts } from './drafts/use-customer-drafts'
import { CustomerDraftsList } from './drafts/view/CustomerDraftsList'
import { draftPick, draftTitle, untitledOf } from './drafts/model'
import type { DraftRow } from './drafts/api'
// ---- owr-s2-7 step 2 (prototype rec.js:209): "Incoming & price asks" › Price asks — S4's one read, price holders only
import { priceAsksRights, usePriceAsks } from './quotes-tab/price-asks'
import { PriceAsksSection } from './quotes-tab/view/PriceAsksSection'

/**
 * F-SA-277 (sales page plan R5, P18; 11-customer-page §3.6): the customer's Quotes & incoming tab — each list that list's own component
 * through its lifted container locked to the customer: Incoming (use-inquiries-list.ts with pane 'host', `sales.inquiries.view`) and
 * Quotes (use-quotes-list.ts, `quotes.view`), each only for a reader who may read it. Each list's reads are its own walled reads with
 * the page's customer (the API's `partyId`, never a filter in the browser); its terms are its own, in memory (typing in one never
 * narrows the other; the page's `tab` stays), and its frame's Export ▾ / Export N / saved views take exactly that list's terms with
 * the lock (ScopedListTools: the file is the screen). One search rule, one row-click rule: a row's click docks its thread (`onPick`);
 * Enter, ⌘↵ and the links open the record's page as the lists do.
 *
 * F-CQ-101 … 104 (customer page › Quotes & incoming, plan.md §2; 10-design §1–§5; settles C15, C25–C27, C34): the tab is the home of
 * everything before an order — the band "Before an order · <customer>" on top (one count read; each number a door `?group=` that
 * filters the lists below to exactly its rows), then Requests & portal orders (what waits on us first), then Quotes; each list opens
 * on its live rows, Most urgent first, says in its head how many it shows and how many closed ones it leaves out (one click away),
 * folds to one quiet line under a door that holds none of its kind, and tells the truth when the customer has none at all. The
 * columns follow the tab's OWN room (never the window); each list keeps its own layout on this tab; ONE card on a phone; New quote /
 * New request for <customer>… open the Sales pages' own windows with the customer set. Change requests are not here (they change a
 * confirmed order). W1 reads the counts on this tab only (W3 lifts the read to the page for the badge).
 */

/** What a row's click hands the page's dock: the record whose thread it shows (the Work tab's one DockPick). */
import type { DockPick } from './view/WorkTab'

export function QuotesIncomingTab({ party, counts, onPick, onFocus, shown }: { party: { id: string; name: string }; /** F-CQ-302: the page's one count read. */ counts: PageCounts; onPick?: (pick: DockPick) => void; /* F-SA-279 */ onFocus?: (pick: DockPick) => void; shown?: DockPick | null }) {
  return (
    <WithMessages namespaces={['parties', BEFORE_ORDER_NS, DRAFT_NS /* od-fx8 W-03: the drafts list's "N still open" and names */, SHEET_NS /* the band draws with it: it comes with the tab, never over the sections */]}>
      <Tab party={party} counts={counts} onPick={onPick} onFocus={onFocus} shown={shown ?? null} />
    </WithMessages>
  )
}

// F-SA-279: `onFocus` — the keys moved the focus to a row (the page's dock follows after its rest); `shown` — the record docked (its row marked).
type SectionProps = { party: { id: string; name: string }; onPick?: ((pick: DockPick) => void) | undefined; onFocus?: ((pick: DockPick) => void) | undefined; shown?: DockPick | null }

/** True until a list of the tab has its size for the first time: its counts, its rows (or that they cannot be read) and its words are here. */
function useListReads(tab: QuotesTab, state: SectionState, answered: boolean, words: readonly string[]): boolean {
  const wordsHere = useListsHere(useLocale(), words, { alone: true })
  return useFirstReads(sectionReads(tab, state, answered && wordsHere))
}

/** F-CQ-104: what a section is asked by the band's head (a New window), counted so the same ask twice opens twice. */
type Ask = { readonly what: 'quote' | 'request'; readonly at: number }

/** F-CQ-101: what a section needs from the tab — the door's terms, its state, its head's count, the band's words for its door. */
type HostProps = SectionProps & { tab: QuotesTab; ask: Ask | null; hidden: boolean; band: Band | null; replyPortal?: PortalState | null /* cq fx5 W3-2 */ }

// ---- cq fx5 W3-2 (walk: Reply to <customer> was drawn for a customer with no portal, and its window had nothing to write): whether the
// customer reads a portal, read ONCE for the tab — only for a reader who may see it (partners.view, as the Reply window reads it) and may
// reply (threads.post). 'off' holds Reply / Ask in both lists before the click, in the window's own words; unknown: not held.
function useReplyPortal(partyId: string, reads: boolean): PortalState | null {
  const api = useOfficeApi()
  const [portal, setPortal] = useState<PortalState | null>(null)
  useEffect(() => {
    if (!reads) {
      setPortal(null)
      return
    }
    let live = true
    getPortalAccess(api, partyId).then(
      (access) => live && setPortal(portalStateOf(access)),
      () => live && setPortal(null),
    )
    return () => {
      live = false
    }
  }, [api, partyId, reads])
  return portal
}
// ---- end cq fx5 W3-2

function Tab({ party, counts, onPick, onFocus, shown }: SectionProps & { counts: PageCounts }) {
  const session = useOfficeSession()
  const quotes = session.permissions.includes('quotes.view')
  const incoming = session.permissions.includes('sales.inquiries.view')
  if (!quotes && !incoming) return null
  return <Body party={party} counts={counts} onPick={onPick} onFocus={onFocus} shown={shown} quotes={quotes} incoming={incoming} />
}

function Body({ party, counts, onPick, onFocus, shown, quotes, incoming }: SectionProps & { counts: PageCounts; quotes: boolean; incoming: boolean }) {
  const { tab, rootRef, onCloseDoor, onDoor, onRetry } = useQuotesTab(party.id, counts) // F-CQ-B: onDoor
  const [ask, setAsk] = useState<Ask | null>(null)
  const band = bandOf(tab.counts, tab.rights, tab.door)
  const session = useOfficeSession()
  const replyPortal = useReplyPortal(party.id, session.permissions.includes('partners.view') && session.permissions.includes('threads.post')) // cq fx5 W3-2
  const sections = { party, onPick, onFocus, shown, tab, ask, hidden: emptyTab(band, tab.door), band, replyPortal }
  // owr-s2-7 step 2: the price asks — read only by a factory price holder (pricelists.view with the grain); anyone else: one line, no call.
  const api = useOfficeApi()
  const askRights = priceAsksRights(session.permissions)
  const priceAsks = usePriceAsks(api, party.id, askRights)
  const agreedHref = askRights.read ? `${companyPrefix(session.company?.code ?? '')}/finance/agreed-prices` : null
  return (
    <QuotesTabFrame
      rootRef={rootRef}
      model={{ partyId: party.id, customer: party.name, tab: { ...tab, rights: { ...tab.rights, quotes, requests: incoming } }, band }}
      actions={{ onNewRequest: () => setAsk({ what: 'request', at: Date.now() }), onNewQuote: () => setAsk({ what: 'quote', at: Date.now() }), onCloseDoor, onDoor /* F-CQ-B */, onRetry }}
      incoming={<IncomingSection {...sections} />}
      quotes={<QuotesSection {...sections} />}
      drafts={tab.rights.drafts && <DraftsSection {...sections} />}
      priceAsks={<PriceAsksSection hook={priceAsks} mayAccept={askRights.accept} agreedHref={agreedHref} expected={tab.counts?.priceAsks ?? null} />}
    />
  )
}

/** Quotes: the customer's quotes (GET /sales/quotes?partyId), the Quotes page's own list. */
function QuotesSection({ party, onPick, onFocus, shown, tab, ask, hidden, replyPortal }: HostProps) {
  const t = useT('parties')
  const b = useT(BEFORE_ORDER_NS)
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const pick = useRef(onPick)
  pick.current = onPick
  const door = tab.door
  const group = tab.terms.quotes
  const host = useMemo<QuotesListHost>(
    () => ({
      basePath: QUOTES_PATH,
      locked: { party: party.id },
      embedded: true,
      terms: 'memory',
      onRowClick: (row, newTab) => (newTab ? void window.open(`${prefix}/sales/quotes/${encodeURIComponent(row.id)}`, '_blank', 'noopener') : pick.current?.({ type: 'Quote', id: row.id, label: row.number, companyId: row.companyId, links: quoteLinksOf(row) /* F-CQ-305 */ })),
      // F-CQ-102 / F-CQ-104: the door's group (else "Not closed"), Most urgent first, the host's columns by the tab's room, no tile reads,
      // this customer's live changes only, the customer's one name, the door's words in State ▾.
      defaultGroup: group ?? 'LIVE',
      defaultSort: 'urgent',
      columns: 'host',
      room: tab.room,
      tiles: false,
      liveParty: party.id,
      customerName: party.name,
      replyPortal: replyPortal ?? null, // cq fx5 W3-2
      groupLabel: door && group && group !== 'LIVE' ? b(`group.${door}`, { customer: party.name }) : null,
    }),
    [party.id, party.name, prefix, group, door, tab.room, b, replyPortal],
  )
  const { model, actions, scope } = useQuotesList(host)
  // F-CQ-104: the band's head asks for a New quote (the customer set: the list's own rule under a lock).
  useAsked(ask, 'quote', () => actions.onNewQuote?.(true))
  const state = sectionStateIn(tab, 'quotes')
  const reads = useListReads(tab, state, model.rows.items !== null || model.rows.problem !== null, QUOTES_LIST_WORDS)
  // ---- cq fx2 W-08 / W-14: every state shown (no "left out" words); the closed groups as doors in the list's own foot.
  const quotesEvery = model.filters.group === null && !model.filters.status
  const quotesFoot = <SectionFoot kind="quotes" customer={party.name} tab={tab} every={quotesEvery} />
  // While a line stands in for the list (no frame, no "N updates · Show"), a live change reads the list again at once.
  useReadAgainWhenEmpty(state !== 'list', model.updates, actions.onShowUpdates)
  // A line stands in for the list: the ONE New quote window still opens here (with the list's own words).
  const dialog = model.newQuote ? (
    <WithMessages namespaces={['sales', 'lists']}>
      <NewQuoteDialog model={model.newQuote} actions={actions} />
    </WithMessages>
  ) : null
  if (hidden) return dialog
  return (
    <TabSection kind="quotes" customer={party.name} tab={tab} aside={dialog} every={quotesEvery} reads={reads}>
      <ScopedListTools listKey={QUOTES_LIST_KEY} layoutKey={QUOTES_LAYOUT_KEY} page={`${prefix}${QUOTES_PATH}`} scope={scope}>
        <QuotesListView
          // F-SA-279: the docked quote's row marked; the keys' row docks after the rest. F-CQ-104: a phone card's door to the thread.
          model={onFocus ? { ...model, foot: quotesFoot, active: { id: shown?.type === 'Quote' ? shown.id : null }, cardDoor: t('customers.work.dock.cardDoor') } : { ...model, foot: quotesFoot }}
          actions={onFocus ? { ...actions, onFocusRow: (row) => onFocus({ type: 'Quote', id: row.id, label: row.number, companyId: row.companyId, links: quoteLinksOf(row) /* F-CQ-305 */ }) } : actions}
        />
      </ScopedListTools>
    </TabSection>
  )
}

/** Requests & portal orders: the customer's requests and portal orders (GET /sales/incoming?partyId&kinds), Incoming's own list. */
function IncomingSection({ party, onPick, onFocus, shown, tab, ask, hidden, replyPortal }: HostProps) {
  const t = useT('parties')
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const pick = useRef(onPick)
  pick.current = onPick
  const listed = useRef<ListAddress>({ ...HOME_ADDRESS, party: party.id })
  const tile = tab.terms.incoming
  const host = useMemo<InquiriesListHost>(
    () => ({
      basePath: PAGE_PATH,
      locked: { party: party.id },
      embedded: true,
      terms: 'memory',
      pane: 'host',
      // A change request is not on this tab (F-CQ-103); on Sales › Incoming it opens Home › Approvals' review window (the list's own rule).
      onRowClick: (row, newTab) => (newTab ? void window.open(rowPageHref(prefix, row, listed.current), '_blank', 'noopener') : pick.current?.({ type: THREAD_TYPE[row.kind], id: row.id, label: row.number, companyId: row.companyId ?? null, links: incomingLinksOf(row) /* F-CQ-305 */ })),
      // F-CQ-103 / F-CQ-104: requests and portal orders only, the door's saved row (else Open), Most urgent first, the host's columns
      // by the tab's room, this customer's live changes only, the customer's one name.
      kinds: TAB_KINDS,
      defaultTile: tile ?? 'OPEN',
      defaultRank: 'urgent',
      columns: 'host',
      room: tab.room,
      liveParty: party.id,
      customerName: party.name,
      replyPortal: replyPortal ?? null, // cq fx5 W3-2
    }),
    [party.id, party.name, prefix, tile, tab.room, replyPortal],
  )
  const { model, actions, slots, scope } = useInquiriesList(host)
  listed.current = model.address
  // F-CQ-104: the band's head asks for a New request (the customer set).
  useAsked(ask, 'request', () => actions.onNew?.())
  const state = sectionStateIn(tab, 'incoming')
  const reads = useListReads(tab, state, model.list !== null || !!model.problem, INCOMING_LIST_WORDS)
  // ---- cq fx2 W-08 / W-14: Rows: All shows every state (no "left out" words); the closed groups as doors in the list's own foot.
  const incomingEvery = model.address.tile === 'ALL'
  const incomingFoot = <SectionFoot kind="incoming" customer={party.name} tab={tab} every={incomingEvery} />
  useReadAgainWhenEmpty(state !== 'list', model.updates, actions.onShowUpdates)
  // A line stands in for the list: the ONE New request window still opens here (with the list's own words).
  const dialog = model.newRequest ? (
    <InquiriesMessages>
      <NewRequestDialog model={model.newRequest} me={model.me} can={model.can} prefix={model.prefix} actions={actions.newRequest} />
    </InquiriesMessages>
  ) : null
  if (hidden) return dialog
  return (
    <TabSection kind="incoming" customer={party.name} tab={tab} aside={dialog} every={incomingEvery} reads={reads}>
      <ScopedListTools listKey={INQUIRIES_LIST_KEY} layoutKey={INQUIRIES_LAYOUT_KEY} page={`${prefix}${PAGE_PATH}`} scope={scope}>
        <InquiriesView
          // F-SA-279: the docked request's row marked; the keys' row docks after the rest (a change request never: its talk is its order's).
          model={onFocus ? { ...model, foot: incomingFoot, active: { pick: shown ? { type: shown.type, id: shown.id } : null }, cardDoor: t('customers.work.dock.cardDoor') } : { ...model, foot: incomingFoot }}
          actions={onFocus ? { ...actions, onFocusRow: (row) => (row.kind === 'CHANGE_REQUEST' ? undefined : onFocus({ type: THREAD_TYPE[row.kind], id: row.id, label: row.number, companyId: row.companyId ?? null, links: incomingLinksOf(row) /* F-CQ-305 */ })) } : actions}
          slots={slots}
        />
      </ScopedListTools>
    </TabSection>
  )
}

/**
 * F-CQ-205 (10-design §3.5; settles C3, C14): "Customer is writing" — the customer's portal drafts, the Work tab's own parts mounted here
 * (one list, no copy): no selection, no export; a row docks the draft's own thread, Open opens the office draft page (od-w2.3). Read
 * only while the section shows (no door, or the WRITING door) and the counts say there is one; never counted but in WRITING.
 */
function DraftsSection({ party, onPick, onFocus, shown, tab, hidden }: HostProps) {
  const b = useT(BEFORE_ORDER_NS)
  const api = useOfficeApi()
  const readPictures = useMemo(() => pictureReader(api), [api])
  const dt = useT(DRAFT_NS)
  const locale = useLocale()
  const untitled = (row: DraftRow) => untitledOf(row, dt, (iso) => formatDate(iso, { locale }))
  const count = tab.counts?.byKind.drafts ?? null
  const showing = tab.terms.drafts && !hidden && count !== 0
  const drafts = useCustomerDrafts(party.id, showing)
  if (hidden) return null
  return (
    <DraftsFrame
      customer={party.name}
      tab={tab}
    >
      <CustomerDraftsList
        model={{ customer: party.name, read: drafts.read, updates: drafts.updates, activeId: shown?.type === 'PortalOrderRequest' ? shown.id : null, wide: (tab.room ?? 0) >= 1100, room: tab.room /* cq fx2 W-04 */, pictures: { read: readPictures, header: b('drafts.picture') } }}
        actions={{
          ...(onPick ? { onRow: (row: DraftRow) => onPick(draftPick(row, draftTitle(row, untitled(row)))) } : {}),
          ...(onFocus ? { onFocusRow: (row: DraftRow) => onFocus(draftPick(row, draftTitle(row, untitled(row)))) } : {}),
          onOpen: drafts.onOpen,
          onRetry: drafts.onRetry,
          onShowUpdates: drafts.onShowUpdates,
        }}
      />
    </DraftsFrame>
  )
}

/** F-CQ-104: serve an ask of the band's head once (the same ask twice: twice; never on arrival). */
function useAsked(ask: Ask | null, what: Ask['what'], open: () => void) {
  const served = useRef<number | null>(null)
  const latest = useRef(open)
  latest.current = open
  useEffect(() => {
    if (!ask || ask.what !== what || served.current === ask.at) return
    served.current = ask.at
    latest.current()
  }, [ask, what])
}

/** While the line stands in for an empty list (no frame, no "N updates · Show"), a live change reads the list again at once. */
function useReadAgainWhenEmpty(empty: boolean, updates: number, readAgain: (() => void) | undefined) {
  const again = useRef(readAgain)
  again.current = readAgain
  useEffect(() => {
    if (empty && updates > 0) again.current?.()
  }, [empty, updates])
}
