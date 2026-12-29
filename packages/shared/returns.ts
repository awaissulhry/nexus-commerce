/**
 * Returns — what the pages To do, Scan in, All returns, Claims, Why they come back, Rules and the return window read from the
 * API (services/returns/desk/*). Types, and the words both sides share. What is decided is decided on the server.
 *
 * Money is `{ cents, currency }` in the money of the order. Fields that end in `Eur` are euro cents. null = "Not known", never 0.
 */
import type { SizeStockView, Tone } from './messages.js'

export type { Tone } from './messages.js'
export interface Money { cents: number; currency: string }

// ── Our words ───────────────────────────────────────────────────────

export const REASONS = {
  small: 'Too small', large: 'Too large', fit: 'Does not fit', mind: 'Changed their mind', colour: 'Colour is different', quality: 'Not good enough',
  broken: 'Arrived broken', defect: 'Broke in use', wrong: 'We sent the wrong item', late: 'Came too late', other: 'Another reason', none: 'No reason given',
} as const
export type ReasonId = keyof typeof REASONS
export const REASON_IDS = Object.keys(REASONS) as ReasonId[]
/** Goods that were not right: we pay the way back, and nothing is taken off. */
export const OUR_FAULT: readonly ReasonId[] = ['broken', 'defect', 'wrong', 'quality']

export const GRADES = [
  { id: 'NEW', key: 1, name: 'New', says: 'Tags on, bag closed' },
  { id: 'LIKE_NEW', key: 2, name: 'Like new', says: 'Tried on, no marks' },
  { id: 'GOOD', key: 3, name: 'Good', says: 'Light marks, clean' },
  { id: 'DAMAGED', key: 4, name: 'Damaged', says: 'Broken or stained' },
  { id: 'UNUSABLE', key: 5, name: 'Not usable', says: 'Cannot be worn again' },
] as const
export type GradeId = (typeof GRADES)[number]['id']
export const gradeName = (id: string | null | undefined): string | null => GRADES.find((g) => g.id === id)?.name ?? null

export const PLACES = [
  { id: 'SELLABLE', name: 'Stock, sell it again', short: 'Stock', done: 'Back in stock', tone: 'success' },
  { id: 'SECOND_QUALITY', name: 'Second quality', short: 'Second quality', done: 'Second quality', tone: 'info' },
  { id: 'REFURBISH', name: 'Repair', short: 'Repair', done: 'In repair', tone: 'warning' },
  { id: 'QUARANTINE', name: 'Set aside, decide later', short: 'Set aside', done: 'Set aside', tone: 'warning' },
  { id: 'SCRAP', name: 'Throw away', short: 'Throw away', done: 'Thrown away', tone: 'neutral' },
] as const
export type PlaceId = (typeof PLACES)[number]['id']
export const placeOf = (id: string | null | undefined) => PLACES.find((p) => p.id === id) ?? null

/** What was wrong in the box. Such a piece never goes into stock, and no money leaves by itself. */
export const ODDS = {
  NOT_OURS: 'Not ours', OTHER_SIZE: 'Ours, other size', OTHER_PRODUCT: 'Ours, other product', NOTHING: 'Nothing', PART_MISSING: 'Part missing', EXTRA: 'Extra item',
} as const
export type OddId = keyof typeof ODDS
export const ODD_IDS = Object.keys(ODDS) as OddId[]
/** The four ticks of the station. */
export const CHECKS = [{ id: 'bag', name: 'Bag is there' }, { id: 'labels', name: 'Labels are on' }, { id: 'parts', name: 'All parts' }, { id: 'works', name: 'Zips and buckles work' }] as const
export type CheckId = (typeof CHECKS)[number]['id']

export const STEPS = {
  answer: { name: 'Answer', says: 'the buyer asks', tone: 'warning' }, way: { name: 'On the way', says: 'nothing to do', tone: 'info' },
  check: { name: 'Check the goods', says: 'here, not checked', tone: 'warning' }, pay: { name: 'Pay back', says: 'checked, not paid', tone: 'warning' },
  look: { name: 'Needs a look', says: 'lost or not sure', tone: 'danger' }, done: { name: 'Done', says: '', tone: 'info' }, amazon: { name: 'Amazon', says: 'Amazon does it', tone: 'neutral' },
} as const satisfies Record<string, { name: string; says: string; tone: Tone }>
export type StepId = keyof typeof STEPS
/** The steps that wait for us: To do, the menu and Today count these. */
export const TODO_STEPS: readonly StepId[] = ['answer', 'check', 'pay', 'look']

// ── What each channel lets a tool do ────────────────────────────────

/** true = Nexus can do it there. A sentence = it cannot, and the next best way. */
export interface ChannelCan { page: string; yes: true | string; label: true | string; here: true | string; pay: true | string; swap: true | string; write: true | string; /** The most that may be taken off, in percent. */ offMax: number; offWords: string; /** A fee on the money back, after the 14 days of the law. A sentence = this channel allows none, so none is ever taken, whatever a rule says. */ fee: true | string }
const BY_MESSAGE = 'Send it in the chat.'
export const RETURN_CAN: Record<string, ChannelCan> = {
  AMAZON: { page: 'Seller Central', yes: 'Amazon lets no tool do this. Do it in Seller Central.', label: 'Amazon sends its own label.', here: 'Amazon has no “it is here”. We note it here only.', pay: 'Amazon lets no tool pay. Pay it in Seller Central, then press “I have paid it”.', swap: 'Amazon has no swap. Take the return, and the buyer orders the new size.', write: 'Amazon allows no note for this.', offMax: 100, offWords: 'Amazon takes a lower amount only with the grade and a photo.', fee: 'Amazon allows no fee.' },
  EBAY: { page: 'eBay', yes: true, label: 'eBay takes a label only on its own page. Add it there.', here: true, pay: true, swap: true, write: true, offMax: 50, offWords: 'eBay allows up to 50 %, when our seller level is good.', fee: 'eBay allows no fee.' },
  SHOPIFY: { page: 'Shopify', yes: true, label: true, here: 'Shopify has no “it is here”. We note it here only.', pay: true, swap: true, write: true, offMax: 100, offWords: 'Only for use that goes further than trying it on.', fee: true },
  ETSY: { page: 'Etsy', yes: 'Etsy lets no tool do this. Do it on Etsy.', label: `Etsy takes no label from us. ${BY_MESSAGE}`, here: 'Etsy has no “it is here”. We note it here only.', pay: 'Etsy lets no tool pay. Pay it on Etsy, then press “I have paid it”.', swap: true, write: 'Etsy lets no tool write. Copy the text.', offMax: 100, offWords: 'Only for use that goes further than trying it on.', fee: true },
}
const OTHER: ChannelCan = { page: 'the shop', yes: 'Nexus cannot do this there. Do it in the shop.', label: `Send the label yourself. ${BY_MESSAGE}`, here: 'We note it here only.', pay: 'Nexus cannot pay there. Pay it in the shop, then press “I have paid it”.', swap: true, write: 'Copy the text.', offMax: 100, offWords: 'Only for use that goes further than trying it on.', fee: true }
export const canOf = (channel: string): ChannelCan => RETURN_CAN[channel.toUpperCase()] ?? OTHER

// ── A return in a list ──────────────────────────────────────────────

/** `code` is stable (for icons), `words` and `sub` are what stands there. */
export interface ReturnFact { code: string; words: string; sub: string | null; tone: Tone }
export interface ReturnClock {
  code: string
  at: string
  /** "today 16:40", "Fri 23:59", "Wed 20 Jan". */
  words: string
  /** "7 h left", "we are closed", "4 days left", "2 days late". */
  left: string
  /** What happens then: "Then eBay pays €279 in full". */
  then: string
  /** The rule it comes from, in one sentence. */
  rule: string
  tone: 'danger' | 'warning' | 'neutral'
  /** It ends on a day we are closed. */
  closed: boolean
  /** The channel gave no date: Nexus counted it. */
  about: boolean
}
/** `swap_asks`: money went back on the order, and a person says if the new size still goes out. */
export type VerbId = 'approve' | 'swap' | 'swap_asks' | 'check' | 'pay' | 'pay_there' | 'pay_other' | 'compare' | 'find_parcel' | 'find_order' | 'claim' | 'answer_there'
/** The one button of a row. `held` = grey, with the reason beside it. */
export interface ReturnVerb { id: VerbId; label: string; held?: string; about?: string }

export interface ReturnPiece {
  /** The row of the return (itemId in every write). */
  id: string
  productId: string | null
  name: string
  size: string | null
  colour: string | null
  sku: string
  ean: string | null
  image: string | null
  quantity: number
  /** What these pieces cost the buyer, all together. */
  paid: Money | null
  grade: GradeId | null
  place: PlaceId | null
  odd: OddId | null
  note: string | null
  photos: string[]
}
export interface ReturnRow {
  id: string
  /** Our number: RMA-26-0878. */
  number: string
  channel: string
  channelName: string
  market: string | null
  country: string | null
  city: string | null
  buyer: string | null
  order: { id: string; number: string } | null
  askedAt: string
  ships: 'US' | 'AMAZON'
  pieces: ReturnPiece[]
  count: number
  reason: { id: ReasonId; words: string }
  /** The buyer's own words, and the same in English when we have it. */
  says: { own: string; en: string | null } | null
  step: StepId
  goods: ReturnFact
  money: ReturnFact
  /** What the buyer paid for these pieces, what went back, what is still to pay (null = not decided or not known). */
  paid: Money | null
  back: Money | null
  toPay: Money | null
  clock: ReturnClock | null
  verb: ReturnVerb | null
  /** The size the buyer asked for. */
  wants: string | null
  /** Can be lost when nobody acts before the clock ends; null = nothing, or not known. */
  loseEur: number | null
  /** What this return costs us. Absent without the right to see money; null = not known yet. */
  costEur?: number | null
}

export interface ReturnsToDo {
  readAt: string
  /** Returns that wait for us: the number of the tab, the menu and Today. */
  count: number
  /** Clocks that end before Monday, and what can be lost by then. */
  monday: { count: number; loseEur: number }
  today: number
  steps: Array<{ id: 'all' | StepId; name: string; says: string; count: number }>
  chips: Array<{ id: string; label: string; count: number; kind: 'time' | 'channel' }>
  rows: ReturnRow[]
  /** "On the way", its first arrival, for the empty page. */
  way: { count: number; nextAt: string | null }
  tabs: ReturnTabs
  notRead: string[]
}
/** The numbers beside the tabs. null = could not be read. */
export interface ReturnTabs { todo: number | null; check: number | null; claims: number | null }

// ── All returns ─────────────────────────────────────────────────────

export const RETURN_VIEWS = { all: 'All', open: 'Open', paid: 'Paid back', swapped: 'Swapped', amazon: 'Amazon’s own', damaged: 'Damaged', size: 'Wrong size', high: '€150 and more' } as const
export type ReturnView = keyof typeof RETURN_VIEWS
export const RETURN_SORTS = { newest: 'Newest', oldest: 'Oldest', clock: 'Clock', cost: 'Costs us most', paid: 'Highest price' } as const
export type ReturnSort = keyof typeof RETURN_SORTS
/** "All returns" shows the returns of so many days until a person wants all. */
export const RETURN_LIST_DAYS = 90
/** So many are read at once, the newest. */
export const RETURN_LIST_MAX = 10_000
export interface AllReturns {
  readAt: string
  rows: ReturnRow[]
  total: number
  page: number
  pageSize: number
  views: Array<{ id: ReturnView; label: string; count: number }>
  /** The list holds the returns of so many days and all that are open; null = of all time (a search always looks everywhere). */
  days: number | null
  /** Returns that the days leave out. */
  older: number
  /** More returns than one answer holds: the newest stand here. */
  cut: boolean
  pieces: number
  choices: { channels: Array<{ id: string; name: string }>; countries: Array<{ id: string; name: string }>; reasons: Array<{ id: ReasonId; name: string }> }
  seesMoney: boolean
  tabs: ReturnTabs
}

// ── Questions before something leaves ───────────────────────────────

/** One line of "What happens": a sign, bold words, a line under them. */
export interface Happens { icon: 'stock' | 'no_stock' | 'shelf' | 'money' | 'card' | 'mail' | 'paper' | 'safe' | 'truck' | 'label' | 'clock' | 'claim' | 'open'; words: string; sub: string }
export interface PayPiece { itemId: string; name: string; size: string | null; image: string | null; quantity: number; grade: GradeId | null; paid: Money | null; /** What is taken off this piece for wear. */ offPercent: number; to: Money }
export type PayHow = 'CARD' | 'STORE_CREDIT' | 'BANK'
export interface PayQuestion {
  returnId: string
  /** HERE: Nexus pays. THERE: a person pays on the channel's page. */
  where: 'HERE' | 'THERE'
  held: string | null
  title: string
  currency: string
  /** The page of the channel: a person can always pay there, then press "It was paid somewhere else". */
  page: { url: string; words: string } | null
  /** The words of the channel when it refused the last try. */
  failed: string | null
  /** The goods are not here, or not checked: said, not forbidden. */
  warn: string | null
  pieces: PayPiece[]
  /** One percent for all pieces; null = the grades are not the same, and each piece has its own. */
  offPercent: number | null
  offChoices: number[]
  offWords: string
  /** The first shipping. `cents` null = the channel did not say. `sure` false = the whole order comes back and this sum was paid without a name: a person says if it is the shipping. */
  firstShipping: { cents: number | null; on: boolean; sure: boolean; words: string }
  wayBack: { cents: number | null; by: 'US' | 'BUYER'; words: string }
  /** A fee after the 14 days, from Rules. */
  feeCents: number
  now: number
  paid: number | null
  already: number
  left: number | null
  hows: Array<{ id: PayHow; name: string; held: string | null }>
  happens: Happens[]
  /** Nothing leaves here: the switch of the channel is off. */
  test: string | null
  /** For THERE: the facts to copy, the page, the photos. */
  there: { page: { url: string; words: string } | null; copy: string; language: string; photos: string[]; photoNeeded: string | null } | null
}
/** What the page sends back: the server works the amount out again and pays only when it is still `expect`. */
export interface PayRequest { offPercent?: number; pieces?: Array<{ itemId: string; cents: number }>; firstShipping?: boolean; wayBack?: 'US' | 'BUYER'; how?: PayHow; expect: number }

export interface CompareView {
  returnId: string
  channelName: string
  ours: Array<{ at: string | null; words: string }>
  theirs: Array<{ at: string | null; words: string }>
  /** PAID: close it. NOT_PAID: it may be paid again. TOO_SOON, NOT_READ: do nothing now. */
  verdict: 'PAID' | 'NOT_PAID' | 'TOO_SOON' | 'NOT_READ'
  title: string
  words: string
  readAt: string
  amount: Money | null
  again: { label: string; held: string | null }
  close: { label: string; held: string | null }
}

export const SWAP_LEAVES = { NOW: 'Today', POSTED: 'When the old one is posted', HERE: 'When the old one is here' } as const
export type SwapLeaves = keyof typeof SWAP_LEAVES
export interface SwapQuestion {
  returnId: string
  held: string | null
  piece: ReturnPiece
  sizes: SizeStockView | null
  picked: { productId: string; size: string } | null
  leaves: SwapLeaves
  keptUntil: string
  free: boolean
  /** The carrier's price for the label, in cents; null = no label, a test one, or not known. The yes sends it back. */
  labelCents: number | null
  happens: Happens[]
  /** The same price: nobody pays anything. */
  price: string
}

export interface ApproveQuestion {
  returnId: string
  /** HERE: Nexus tells the channel. THERE: a person says it on the channel's page, then "I have done it". */
  where: 'HERE' | 'THERE'
  held: string | null
  /** Why the rules did not say yes by themselves. */
  why: string | null
  wayBack: { by: 'US' | 'BUYER'; words: string; cents: number | null }
  label: { held: string | null; test: boolean; /** The carrier's price now, in cents. The yes sends it back; a label that became dearer is not bought. */ cents: number | null }
  /** The buyer keeps the goods for a part of the money, or for all of it. */
  keep: { held: string | null; suggestCents: number | null }
  page: { url: string; words: string } | null
  happens: Happens[]
}

// ── The station ─────────────────────────────────────────────────────

export interface GradeEffect { grade: GradeId; place: PlaceId; offPercent: number; photoNeeded: boolean; toPay: Money | null; costEur?: number | null; costWords?: string; happens: Happens[]; done: string }
export interface StationView {
  row: ReturnRow
  /** The pieces that wait for a grade. */
  waits: number
  /** What the team wrote at this return, the newest first: the person at the table reads it before the check. */
  teamNotes: string[]
  /** The buyer gets another size for it, or asked for one: said before the goods are booked, so nobody pays by mistake. null = no. */
  swap: { title: string; words: string } | null
  grades: GradeEffect[]
  odd: { happens: Happens[]; done: string }
  pay: { mode: 'NOW' | 'THERE' | 'SWAP' | 'PAID' | 'NONE'; picked: boolean; held: string | null; words: string }
  note: { mode: 'SEND' | 'COPY' | 'NONE'; picked: boolean; held: string | null; language: string | null; text: string | null; words: string }
  /** Free pieces of this size here, now. */
  stock: number | null
  held: string | null
}
export interface FindAnswer {
  code: string
  /** One: open it. More: choose. None: `orders` to make a return from, or a parcel without a paper. */
  returns: ReturnRow[]
  orders: Array<{ id: string; number: string; channel: string; channelName: string; buyer: string | null; city: string | null; image: string | null; words: string; held: string | null }>
  product: { id: string; name: string; size: string | null; colour: string | null; sku: string; image: string | null } | null
  words: string
}
export interface StationToday { readAt: string; checked: number; waiting: number; /** Middle time of one check today; null = fewer than three. */ secondsEach: number | null; next: ReturnRow[]; done: Array<{ id: string; number: string; name: string; size: string | null; words: string; at: string }>; tabs: ReturnTabs }
export interface CheckRequest {
  pieces: Array<{ itemId: string; pieces?: number; grade?: GradeId; place?: PlaceId; odd?: OddId; foundProductId?: string | null; note?: string | null; checks?: CheckId[]; scrapReason?: string | null }>
  offPercent?: number
  pay?: 'NOW' | 'LATER'
  /** The amount the button showed, in cents of the order's money. Needed with pay NOW. */
  expect?: number
  sendNote?: boolean
}
/** One line for each thing "Done" did, or did not do and why. */
export interface CheckDone { returnId: string; done: Array<{ part: 'goods' | 'stock' | 'money' | 'note' | 'channel' | 'claim' | 'swap'; ok: boolean; words: string }>; undoUntil: string | null; checkId: string; row: ReturnRow; there: { url: string; words: string } | null; copy: string | null }

// ── The window ──────────────────────────────────────────────────────

export type WindowActId = 'approve' | 'decline' | 'label' | 'check' | 'pay' | 'swap' | 'claim' | 'write' | 'close'
export interface ReturnWindow {
  readAt: string
  row: ReturnRow
  /** The next step in words, with its button. */
  next: { tone: Tone; title: string; words: string }
  acts: Record<WindowActId, { label: string; held: string | null }>
  way: Array<{ id: string; name: string; at: string | null; sub: string | null; done: boolean }>
  link: { words: string; url: string } | null
  money: {
    lines: Array<{ words: string; amount: string }>
    total: { words: string; amount: string } | null
    /** Paid once, and not all of it: what is left, and the page where a person pays it. */
    more: { words: string; page: { url: string; words: string } | null } | null
    note: string
    /** Every payment and try, newest first. */
    history: Array<{ id: string; at: string; words: string; sub: string | null; tone: Tone; creditNote: string | null; canNumber: boolean }>
  }
  label: { carrier: string | null; tracking: string | null; url: string | null; test: boolean; paidBy: 'US' | 'BUYER' | null; costEur: number | null; sentAt: string | null; lastScanAt: string | null } | null
  papers: { barcode: string; /** Why there is no withdrawal form; null = it can be saved. */ withdrawalHeld: string | null; creditNoteNeeded: string | null }
  guarantee: { type: 'STANDARD' | 'WARRANTY' | 'DEFECT'; status: string | null; result: string | null; makerNumber: string | null }
  swap: { id: string; state: string; words: string; order: { id: string; number: string } | null; canStop: string | null; /** Money went back on the order without a name: the new size waits for a yes to this sum (`POST …/swap/go-on`). */ asks?: { cents: number; words: string } | null } | null
  told: Array<{ id: string; kind: string; words: string; tone: Tone; at: string; undoUntil: string | null }>
  buyer: { orders: number | null; returns: number | null; threadId: string | null; messages: number | null }
  claims: Array<{ id: string; words: string; tone: Tone }>
  notes: Array<{ id: string; by: string | null; at: string; text: string }>
  cost?: ReturnCost | null
  notRead: string[]
}
export interface ReturnEvent { id: string; at: string; who: string | null; words: string; sub: string | null; tone: Tone }

// ── Claims ──────────────────────────────────────────────────────────

export const CLAIM_KINDS = {
  SAFET: { name: 'Amazon SAFE-T', short: 'SAFE-T', rule: '60 days after Amazon took the money from us.' },
  AMAZON_STOCK: { name: 'Amazon warehouse stock', short: 'Amazon stock', rule: 'From day 45 to day 105 after the money went back.' },
  EBAY_REPORT: { name: 'eBay: report the buyer', short: 'eBay report', rule: 'eBay gives the label back, €7.30 at most.' },
  CARRIER: { name: 'Carrier', short: 'Carrier', rule: 'The days stand in your contract with the carrier.' },
} as const
export type ClaimKind = keyof typeof CLAIM_KINDS
export const CLAIM_STATES = { send: 'To send', sent: 'Sent, no money yet', early: 'Too early', paid: 'Money came', no: 'They said no' } as const
export type ClaimState = keyof typeof CLAIM_STATES
export interface ClaimRow {
  id: string
  kind: ClaimKind
  state: ClaimState
  title: string
  who: string
  channel: string
  market: string | null
  product: { name: string; size: string | null; colour: string | null; image: string | null; sku: string | null } | null
  quantity: number
  order: { id: string | null; number: string } | null
  returnId: string | null
  amount: Money | null
  /** There is a sum, and this person may not see it: it is what the goods cost us. */
  amountHidden?: boolean
  /** "Last day Mon 11 Jan", "From Wed 20 Jan", "Sent Tue 29 Dec". */
  when: string
  whenSub: string
  tone: 'danger' | 'warning' | 'neutral'
  lastDay: string | null
}
export interface ClaimsView {
  readAt: string
  state: ClaimState
  counts: Record<ClaimState, number>
  /** Euro cents. */
  sums: { endsIn7Days: number; toAsk: number; sent: number; came90Days: number }
  /** The sums leave out claims whose sum this person may not see. */
  sumsHidden?: boolean
  rows: ClaimRow[]
  tabs: ReturnTabs
}
export interface ClaimDetail {
  row: ClaimRow
  most: string
  rule: string
  proof: Array<{ words: string; sub: string; ok: boolean; photo: string | null }>
  text: { own: string; en: string; language: string }
  page: { url: string; words: string } | null
  sent: { at: string; by: string | null; caseNumber: string | null } | null
  result: { words: string; at: string } | null
  acts: Record<'sent' | 'result' | 'leave' | 'again', string | null>
}

// ── Why they come back ──────────────────────────────────────────────

/** One return's cost in euro cents. `null` in a part = not known; `total` is null while a part that counts is not known. */
export interface ReturnCost { there: number | null; back: number | null; fees: number | null; lost: number | null; total: number | null; sure: boolean; words: string }
/** `tone`: high = 15 % or more · some = 10 to 14 % · few = less · none = fewer than 15 sold, or nothing: no colour. `why`: most pieces first. */
export interface WhyCell { productId: string; size: string | null; sold: number; back: number; percent: number | null; tone: 'high' | 'some' | 'few' | 'none'; way: 'small' | 'large' | null; why: Array<{ id: ReasonId; pieces: number }> }
export interface WhyView {
  readAt: string
  days: number
  channel: string | null
  type: string | null
  totals: { back: number; sold: number; percent: number | null; costEur?: number | null; eachEur?: number | null; costKnown?: number; costNotKnown?: number }
  findings: Array<{ id: string; kind: 'SIZE' | 'BROKEN'; title: string; name: string; colour: string | null; image: string | null; productId: string; productIds: string[]; size: string | null; groupId: string; bars: Array<{ label: string; percent: number }>; words: string; buttons: Array<{ id: 'size_table' | 'ask_first' | 'delivery' | 'supplier'; label: string; about?: string; held?: string }> }>
  scales: Array<{ sizes: string[]; rows: Array<{ groupId: string; name: string; colour: string | null; image: string | null; cells: Array<WhyCell | null> }> }>
  hidden: number
  reasons: Array<{ id: ReasonId; label: string; pieces: number; percent: number }>
  /** `fees` null = the channel's record says nothing yet; `feesNotKnown` = for so many returns: `each` is without them. */
  costs?: Array<{ id: string; name: string; returns: number; there: number; back: number; fees: number | null; feesNotKnown: number; lost: number; each: number }>
  countries: Array<{ id: string; name: string; returns: number; eachEur?: number | null }>
  buyers: Array<{ id: string; name: string; channel: string; back: number; of: number; boughtEur?: number; words: string }>
  /** Why the list of buyers is not there; null = it is. */
  buyersHeld: string | null
  helped: Array<{ id: string; words: string; name: string; image: string | null; at: string; before: number | null; after: number | null }>
  /** How these returns ended: money back, store credit, another size, nothing. Returns that are open are in none. */
  mix: Array<{ id: 'MONEY' | 'CREDIT' | 'SWAP' | 'NOTHING'; name: string; returns: number }>
  /** Middle number of days from the request to the money; null = fewer than three. */
  daysToMoney: number | null
  types: string[]
  tabs: ReturnTabs
}

// ── Rules ───────────────────────────────────────────────────────────

export const RULE_COLUMNS = { AMAZON: 'Amazon, we ship', AMAZON_SHIPS: 'Amazon ships', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' } as const
export type RuleColumn = keyof typeof RULE_COLUMNS
export const RULE_LINES = {
  days: { name: 'Days to send back', says: 'the law: 14 at least' }, whoPays: { name: 'Who pays the way back', says: 'size or changed mind' }, ourFault: { name: 'Broken or wrong item', says: 'who pays the way back' },
  autoYes: { name: 'Say yes by itself', says: 'inside the days, not broken; the buyer gets a note' }, lookFirst: { name: 'Dear goods: ask me first', says: 'no yes by itself from this price' }, autoLabel: { name: 'Label by itself', says: 'with the yes' }, keepIt: { name: 'Cheap goods: keep it', says: 'money back, no parcel' },
  payAfter: { name: 'Pay after the check', says: 'new or like new' }, moneyBack: { name: 'Money back within', says: 'the clock, from the day they ask' }, fee: { name: 'Fee on the money back', says: 'only after the 14 days' }, note: { name: 'Note “it is here”', says: 'sent through Messages' },
  swapFree: { name: 'Swap the size', says: 'who pays the way back' }, swapLeaves: { name: 'The new size leaves', says: 'when they swap' },
} as const
export type RuleLine = keyof typeof RULE_LINES
/** `lock` = the channel or the law decides, and says what. Else `value` is ours, and `choices` what it may be. */
export type RuleCell = { lock: string } | { value: string | number | boolean; choices?: Array<{ value: string | number; label: string }>; held?: string; /** Said beside it. */ note?: string; /** Asked before it is switched on. */ asks?: string }
export interface ReturnExceptionView { id: string; name: string; on: boolean; says: string; channels: string[]; countries: string[]; productTypes: string[]; boughtFrom: string | null; boughtTo: string | null; companies: boolean; windowDays: number | null; backUntil: string | null; askFirst: boolean; feePercent: number | null; notTaken: boolean; /** Something in it does not count, and why: a fee where the channel allows none. */ warn: string | null }
export interface GradeRule { grade: GradeId; place: PlaceId; offPercent: number }
/** `country` = where the buyer is ("*" = every other country). The label for the way back leads here. */
export interface ReturnAddressInput { country: string; name: string; address: string; address2?: string | null; postalCode: string; city: string; toCountry: string }
export interface ReturnAddress { country: string; name: string; lines: string[]; used: boolean }
export const TEXT_KINDS = { yes: { name: 'Yes, send it back', says: 'goes with the label' }, label: { name: 'Your label is ready', says: 'if it comes later' }, here: { name: 'It is here', says: 'after the scan' }, paid: { name: 'The money is paid', says: 'when it is proven' }, no: { name: 'We cannot take it', says: 'with our reason' }, swap: { name: 'Your new size', says: 'with the label of the old one' }, odd: { name: 'Another item in the parcel', says: 'when the wrong thing came' } } as const
export type ReturnTextKind = keyof typeof TEXT_KINDS
export const TEXT_LANGUAGES = ['it', 'de', 'fr', 'es', 'en'] as const
export interface ReturnRules {
  readAt: string
  version: number
  lines: Array<{ id: RuleLine; name: string; says: string; cells: Record<RuleColumn, RuleCell> }>
  /** The rules of a whole channel that a person switched off on the old page Policies: the start rules count, and this one can go on again. */
  off: Array<{ id: string; column: RuleColumn; name: string; says: string }>
  exceptions: ReturnExceptionView[]
  grades: GradeRule[]
  reasons: Array<{ id: ReasonId; name: string; amazon: string; ebay: string; shopify: string; pieces: number }>
  /** The words of a channel that nobody has put into our list yet, and those a person did. */
  words: Array<{ channel: string; word: string; reason: ReasonId | null; pieces: number }>
  /** `own` = what a person typed, to edit; null = the address of the warehouse, which counts while nobody wrote another. */
  addresses: Array<ReturnAddress & { countryName: string; says: string; own: ReturnAddressInput | null }>
  /** `ready` false = another language of this text was changed later: look at this one too. */
  texts: Array<{ kind: ReturnTextKind; name: string; says: string; languages: Array<{ id: string; ready: boolean; own: boolean }> }>
  /** "12 of the last 20 returns: yes by itself. 8 asked you first." */
  last: { yes: number; of: number }
  switches: Array<{ id: string; name: string; on: boolean; words: string }>
  canEdit: boolean
  productTypes: string[]
  tabs: ReturnTabs
}
export interface RuleText { kind: ReturnTextKind; version: number; fields: string[]; languages: Array<{ id: string; name: string; text: string; start: string; own: boolean }> }
export interface TryAnswer { lines: Array<{ tone: 'ok' | 'ask' | 'no'; words: string; sub: string }> }
