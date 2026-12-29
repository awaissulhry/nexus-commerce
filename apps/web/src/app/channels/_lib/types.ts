/** What `/api/channel-desk`, `/api/change-history` and `/api/deleted` answer (the server's own words: `services/channel-desk/`, `services/change-history/`, `services/recycle-bin/`). */
export type Tone = 'success' | 'danger' | 'warning' | 'neutral'
export interface DeskAccount {
  id: string; channel: string; channelName: string; name: string; kind: 'shop' | 'ads'; isMain: boolean; color: string | null; sub: string
  state: 'SIGN_IN_ENDED' | 'PROBLEMS' | 'WEAK' | 'ENDS_SOON' | 'OK' | 'NOT_CHECKED' | 'NOT_CONNECTED'; word: string; tone: Tone; problems: number; ownedElsewhere: boolean
  /** Orders of it that Nexus could not take in; they stand in Orders › Needs you. null = not known now. */
  ordersNotTaken?: number | null
}
export interface May { send: boolean; fix: boolean; connect: boolean; manage: boolean; jobs: boolean; history: boolean; raw: boolean }
export interface DeskView { accounts: DeskAccount[]; toConnect: Array<{ channel: string; channelName: string }>; toSolve: number; readAt: string; may: May }
export interface Fact { id: 'signIn' | 'sent' | 'waiting' | 'order' | 'different' | 'calls'; label: string; value: string; at: string | null; sub: string; tone: 'good' | 'bad' | 'plain' }
export interface Waiting { total: number; stock: number; price: number; other: number; oldestAt: string | null; words: string; stopped: boolean }
export interface SignInCard { endedAt: string; name: string; why: string; effects: Array<{ what: string; title: string; words: string }>; waiting: number }
export interface AccountDetail { account: DeskAccount; facts: Fact[]; waiting: Waiting; signIn: SignInCard | null; checkedAt: string | null; lastGoodAt: string | null; /** Listings with another value on the channel, by the last comparison. */ compared: number }

export type FaultState = 'open' | 'muted' | 'solved'
export interface ChangeView { label: string; from: string | null; to: string | null; currency: string | null; note?: string | null }
export interface ProblemProduct { listingId: string | null; productId: string | null; name: string; detail: string; photo: string | null; place: string; market: string | null; change: ChangeView | null }
export interface ProblemView {
  key: string; kind: string; tone: 'danger' | 'warning'; title: string; why: string; says: { who: string; text: string; code: string | null } | null; products: ProblemProduct[]; faces: Array<string | null>; total: number
  changes: number; sendIds: string[]; act: 'fix' | 'again' | 'open'; link: { words: string; href: string } | null; since: string; state: FaultState; stateBy: string | null; stateAt: string | null
}
export interface ProblemsView { counts: Record<FaultState, number>; groups: ProblemView[] }
export interface FixRow { listingId: string; productId: string; name: string; detail: string; photo: string | null; market: string; known: string | null; value: string; suggested: string | null; from: string | null; options: string[]; canKeep: boolean; held: string | null }
export interface FixLook { key: string; field: string; words: string; place: string; channel: string; rows: FixRow[] }
export interface FixAnswer { saved: number; sent: number; needPublish: number; refused: Array<{ listingId: string; words: string }>; kept: number }

export type LeftOutReason = 'newer' | 'old' | 'held' | 'removal' | 'not_failed'
export interface SendAgainLook {
  count: number; kinds: { price: number; stock: number; other: number }; goesTo: string[]; leftOut: Partial<Record<LeftOutReason, number>>; more: boolean; askedAt: string
  left: Array<{ id: string; reason: LeftOutReason; name: string; photo: string | null; label: string; from: string | null; to: string | null; currency: string | null; at: string }>
}

export interface Who { kind: 'person' | 'claude' | 'rule' | 'order' | 'nexus'; name: string }
export type ActivityKind = 'push' | 'call' | 'incoming' | 'job'
export type RowState = 'wait' | 'ok' | 'bad' | 'slow' | 'off'
export interface ActivityRow {
  id: string; kind: ActivityKind; at: string; title: string; detail: string; photo: string | null; productId: string | null
  what: { words: string | null; change: { kind: 'price' | 'stock' | 'other'; from: string | null; to: string | null; currency: string | null } | null }
  channel: string | null; place: string; accountId: string | null; state: RowState; word: string; tries: number | null; who: Who | null; act: 'cancel' | 'again' | 'read' | 'run' | null; job?: string
}
export interface ActivityPage { again: string[]; rows: ActivityRow[]; total: number; page: number; pageSize: number; counts: Record<ActivityKind | 'all' | 'errors', number> }
export interface ActivityHead {
  hours: Array<{ at: string; calls: number; failed: number }>
  facts: { waiting: number; oldestAt: string | null; failed: number; refused: number; slowMs: number | null; limit: { percent: number; words: string } | null }
}
export interface ActivityDetail {
  row: ActivityRow; means: string | null; says: { who: string; text: string; code: string | null } | null; steps: Array<{ at: string; words: string; tone: 'plain' | 'info' | 'bad' | 'good' }>
  facts: Array<{ label: string; value: string }>; sameProduct: number; raw: { sent: unknown; got: unknown } | null; rawHeld: string | null
}

export interface KeyView { id: 'signIn' | 'short' | 'app'; name: string; what: string; endsAt: string | null; since: string | null; hasEnd: boolean; tone: 'good' | 'warn' | 'bad' }
/** An Amazon market before it goes off or on: what is open there. `held` = why it cannot go off. */
export interface MarketLook { market: string; name: string; on: boolean; live: number; openOrders: number; openReturns: number; held: string | null; offSince: string | null; /** It goes on: its orders since then are read too. */ readsSince: string | null }
export interface ConnectionView {
  keys: KeyView[]; checkedAt: string | null
  account: { name: string; nameThere: string | null; color: string | null; isMain: boolean; business: string | null; connectedAt: string; connectedBy: string | null; listings: number; region: string | null; managedBy: string; lastError: { at: string | null; words: string } | null }
  safety: { state: 'on' | 'stopped' | 'unknown'; words: string } | null
  rights: Array<{ words: string; has: boolean; scopes: string[] }>
  markets: Array<{ market: string; name: string; live: number; wrong: number; sentAt: string | null; orderAt: string | null; /** Nexus reads this market; null = this channel has no switch for a market. */ on: boolean | null }>
  calls: { total: number; failed: number; slowMs: number | null; room: { left: number; of: number } | null; givenUp: number }
  messages: MessagesView
}
/** What the channel tells Nexus by itself (api: channel-desk/messages-in.ts, shopify/order-reading.ts). */
export interface OrderReading { shop: string | null; switchOn: boolean; since: string | null; earlier: { since: string; awaySince: string; awayDays: number } | null; openOrders: number }
export interface MessagesView {
  last: { at: string; what: string } | null; day: number; notTaken: Array<{ at: string; words: string }>; tells: boolean
  shop: { name: string | null; twice: boolean; ownSecret: boolean; addresses: Array<{ what: string; address: string }>; orders: OrderReading | null } | null
}
export interface ConnectionLogRow { id: string; at: string; words: string; detail: string | null; who: Who; tone: 'good' | 'bad' | 'plain' }

export const HISTORY_KINDS = ['prices', 'stock', 'texts', 'listings', 'orders', 'settings', 'channels', 'ads', 'other'] as const
export type HistoryKind = (typeof HISTORY_KINDS)[number]
export interface HistoryRow {
  id: string; kind: HistoryKind; at: string; title: string; detail: string; photo: string | null; productId: string | null; href: string | null
  changes: Array<{ label: string; from: string | null; to: string | null; currency: string | null; unknownBefore?: true }>; hidden: number; who: Who
  undo: { can: boolean; words: string | null; asks?: boolean; done?: boolean; label?: string }
}
export interface HistoryPage { rows: HistoryRow[]; total: number; page: number; pageSize: number; counts: Record<HistoryKind | 'all', number> }
export interface UndoQuestion {
  title: string; sub: string; line: { name: string; detail: string; photo: string | null; label: string; from: string | null; to: string | null; currency: string | null } | null; notes: string[]; yes: string; changed: boolean
}
export type BinKind = 'product' | 'order' | 'shipment' | 'purchaseOrder' | 'inboundShipment'
export interface DeletedRow { kind: BinKind; id: string; title: string; detail: string; photo: string | null; comesBack: string; usedIn: string | null; mustStayUntil: string | null; /** 7, or 11 with an invoice or a credit note. */ mustStayYears?: number; who: Who | null; at: string; canRestore: boolean }
export interface DeletedPage { rows: DeletedRow[]; counts: Record<BinKind | 'all', number>; total: number; page: number; pageSize: number; canPurge: boolean }
export interface PurgePlan { kind: BinKind; goes: Array<{ id: string; label: string; detail: string | null; deletedAt: string }>; stays: Array<{ id: string; label: string; reason: string }>; more: boolean }
export interface SavedSearch { id: string; name: string; surface: string; filters: Record<string, string> }
export interface ErrorGroup { id: string; channel: string; operation: string; errorType: string | null; errorCode: string | null; sampleMessage: string | null; count: number; firstSeen: string; lastSeen: string; resolutionStatus: 'ACTIVE' | 'RESOLVED' | 'MUTED' | 'IGNORED'; resolvedBy: string | null; notes: string | null }
export interface JobRun { jobName: string; startedAt: string; finishedAt: string | null; status: string; errorMessage: string | null; outputSummary: string | null; triggeredBy: string; durationMs: number | null }

export type CellState = 'list' | 'known' | 'missing' | 'notUsed'
export interface ValueCell { state: CellState; word: string | null; unseen?: true }
export interface ValuePlace { id: string; channel: string; market: string; name: string; language: string }
export interface ValueRow { value: string; english: string | null; code: string | null; products: number; cells: Record<string, ValueCell>; missing: number }
export interface FieldView { attribute: string; label: string; places: ValuePlace[]; rows: ValueRow[]; missing: number }
export interface ValuesHead { fields: Array<{ attribute: string; label: string; missing: number; values: number }>; more: Array<{ attribute: string; label: string }>; missing: number; ours: string }
export interface ValueEdit { value: string; channel: string; market: string; word: string | null }
export interface Proposal { value: string; channel: string; market: string; word: string; from: string }
export interface SizeScale { id: string; label: string; from: string; to: string[]; rows: Array<{ value: string; cells: Record<string, string | null>; products: number }>; missing: number; used: boolean }
export interface SizeEdit { from: string; to: string; value: string; word: string | null }
export interface EventRow { id: string; at: string; type: string; words: string; tone: 'plain' | 'good' | 'bad'; title: string; detail: string; photo: string | null; href: string | null; facts: Array<{ label: string; value: string }>; who: Who | null }
export interface EventsPage { rows: EventRow[]; total: number; page: number; pageSize: number; counts: Array<{ type: string; words: string; count: number }> }

/** "Not the same on eBay": what the last comparison found, value beside value. */
export interface DifferentRow { listingId: string; productId: string; name: string; detail: string; photo: string | null; place: string; market: string; values: Array<{ label: string; ours: string | null; theirs: string | null; kind: 'stock' | 'price' | 'other'; foundAt: string | null }>; checkedAt: string }
export interface DifferentView { rows: DifferentRow[]; total: number }
/** What "Send our value" may send, for each listing (`POST /sync-logs/failing-listings/retry`). */
export interface SendPlan { lines: Array<{ channelListingId: string; stock: SendPart; price: SendPart }>; totals: { listings: number; stock: number; prices: number; nothing: number } }
interface SendPart { sends: boolean; value: number | null; currency: string | null; reason: string | null }
