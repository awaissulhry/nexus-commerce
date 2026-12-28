/**
 * Orders — what the pages Needs you, All orders, Buyers and the order window read from the API (services/orders/*). Types and
 * the few words both sides share; the reasons and their buttons live in order-needs.ts.
 */
import type { Need, NeedKind, OrderState } from './order-needs.js'
import type { SizeStockView, Tone } from './messages.js'

/** `sku` and `size` = what is SENT. `orderedSku` = what the buyer ordered, only when we send another size; null = as ordered. */
export interface OrderLine { id: string; sku: string; orderedSku: string | null; productId: string | null; name: string; size: string | null; colour: string | null; quantity: number; image: string | null; /** What this line cost the buyer, in the order's currency; null = the channel did not say. */ amount: number | null }
/**
 * What the shop says about the money of an order that has not left. NOT_PAID: it has not come (a bank transfer, a card that is
 * still checked). ON_DELIVERY: it is paid at the door, and is sent like any other. Nothing = paid, or nobody said.
 */
export type OrderPayment = 'NOT_PAID' | 'ON_DELIVERY'
export const ORDER_PAYMENT_WORDS: Record<OrderPayment, string> = { NOT_PAID: 'Not paid yet', ON_DELIVERY: 'Pay on delivery' }
/** Asked once before a label for an order that is not paid; the answer is never "you cannot". */
export const NOT_PAID_QUESTION = {
  title: 'This order is not paid yet',
  words: 'The channel says: not paid. Is it paid on delivery, or do you know that the money came? Then print the label.',
  yes: 'Print the label', no: 'Wait for the money',
} as const
export interface ShipByView { at: string; /** "today 17:00", "2 days late". */ words: string; tone: Tone }
/** One order in a list. Money of the shop (cost, profit) stands in `money` only when it was asked for and this person may see it. */
export interface OrderRow {
  id: string
  number: string
  channel: string
  channelName: string
  /** "IT", "UK"; null = the channel names none (eBay). */
  market: string | null
  /** Where the parcel goes. */
  country: string | null
  city: string | null
  buyer: string | null
  /** All orders of this buyer that Nexus knows, this one too; null = nobody can know (Amazon). */
  buyerOrders: number | null
  /** Bought at; null = the channel did not say. */
  boughtAt: string | null
  shipBy: ShipByView | null
  state: OrderState
  stateWords: string
  stateTone: Tone
  ships: 'US' | 'AMAZON'
  /** Its parcel goes with a carrier we pay ourselves: the number is missing, or it is typed. Absent = no such parcel. */
  byHand?: 'TRACKING' | 'SHIP'
  /** Amazon Prime: a late parcel counts double there. */
  prime?: boolean
  payment?: OrderPayment
  /** The first lines; `moreLines` = how many are not here. */
  lines: OrderLine[]
  moreLines: number
  pieces: number
  total: { amount: number; currency: string }
  tags: Array<{ id: string; name: string; colour: string | null }>
  /** The reason it needs somebody; null = nothing stops it. */
  need: Need | null
  /** Its other reasons, for the small "+2". */
  also: NeedKind[]
  /** Only when it was asked for and this person may see money; null = not known (no price yet, cancelled). */
  money?: OrderMoney | null
}

export interface TopBar {
  /** Parcels that must leave today, late ones with them. */
  today: number
  late: number
  /** Orders in the ship queue whose goods are here and that can leave as they are: they can get a label now. null = the stock could not be read. */
  canGo: { count: number; orderIds: string[]; /** The same orders by name, for the list of labels. */ orders: Array<{ id: string; number: string; buyer: string | null }>; /** Their goods are here too, but a person decides something first (another size, a cancel, the buyer): never in the list of labels. */ ask: number } | null
}
/** An order that a channel sent and Nexus could not take in: it stands in no list, so it is said here (services/orders/not-taken). */
export interface NotTakenRow {
  id: string
  channel: string
  channelName: string
  /** The name of the account it came from; null = not known. */
  account: string | null
  connectionId: string | null
  /** The channel's number; null = it sent none. */
  number: string | null
  /** "Etsy sent an order that Nexus could not read: 1234567890". */
  title: string
  /** It is in Nexus, but not as the channel has it now: its id here; null = it is not in Nexus at all. */
  orderId: string | null
  /** The reason, in words. */
  why: string
  since: string
  /** How often it was read and could not be written. */
  times: number
  /** When Nexus asks for it again by itself. */
  nextTryAt: string | null
  /** The order on the channel's own page. */
  link: { words: string; url: string } | null
}
export interface NeedsYouView {
  readAt: string
  /** Orders that wait for a person: the number in the menu. All of `went` together count as one. */
  count: number
  /** Cancelled in Nexus while their channel says that they shipped: one group, at the end of `rows`, the newest cancel first. */
  went: number
  /** Orders that wait for the buyer, the channel or a time. */
  others: number
  chips: Array<{ id: string; label: string; count: number }>
  rows: OrderRow[]
  /** Orders that are not in Nexus at all; each counts in `count`. */
  notTaken: NotTakenRow[]
  /** More rows than one answer holds. */
  more: number
  top: TopBar
  /** The orders that can get a label now, soonest first, when they were asked for (Today). */
  first?: OrderRow[]
  /** What could not be read now, in words ("stock"); empty = everything. */
  notRead: string[]
}

/** What one order brought, in euro CENTS. null = not known, and `why` says it. Ads are in no single order. */
export interface OrderMoney {
  /** What the buyer paid, with VAT. */
  paid: number
  vat: number
  vatPercent: number | null
  /** Without VAT. */
  sales: number
  /** Went back, without VAT (in the profit) and as the buyer got it. */
  refunds: number
  paidBack: number
  fees: number
  /** false = an estimate: the channel has not said it yet. */
  feesSure: boolean
  shipping: number | null
  shippingSure: boolean
  goods: number | null
  /** false = today's cost of the product, not the one of that day. */
  goodsSure: boolean
  /** Labels of the way back that we pay, and the parcel of a swap: a part of its own, as in Insights. 0 = none. */
  returnLabels: number
  profit: number | null
  margin: number | null
  why: string[]
  /** Amazon sent it: its shipping stands in the fees. */
  byAmazon: boolean
}

export const ORDER_VIEWS = ['all', 'to_ship', 'not_paid', 'size', 'hold', 'shipped', 'returned', 'no_invoice', 'cancelled', 'trash'] as const
export type OrderView = (typeof ORDER_VIEWS)[number]
export const ORDER_VIEW_LABELS: Record<OrderView, string> = { all: 'All', to_ship: 'To ship', not_paid: 'Not paid yet', size: 'Waiting for size', hold: 'On hold', shipped: 'Shipped', returned: 'Returned', no_invoice: 'No invoice', cancelled: 'Cancelled', trash: 'Trash' }
export const ORDER_SORTS = ['newest', 'oldest', 'ship_by', 'total_high', 'total_low', 'buyer'] as const
export type OrderSort = (typeof ORDER_SORTS)[number]
export const ORDER_SORT_LABELS: Record<OrderSort, string> = { newest: 'Newest first', oldest: 'Oldest first', ship_by: 'Ship by, soonest first', total_high: 'Total, high to low', total_low: 'Total, low to high', buyer: 'Buyer, A to Z' }

/** One row of All orders: the row of every list, and what its columns can show. */
export interface AllOrdersRow extends OrderRow {
  tracking: { number: string; url: string | null; carrier: string | null } | null
  invoice: string | null
  /** The shop's account on the channel. */
  account: string | null
  warehouse: string | null
  shippedAt: string | null
  deliveredAt: string | null
  /** Its page on the channel. */
  link: { words: string; url: string } | null
}
export interface AllOrdersView {
  readAt: string
  rows: AllOrdersRow[]
  total: number
  page: number
  pageSize: number
  views: Array<{ id: OrderView; label: string; count: number }>
  seesMoney: boolean
  notRead: string[]
}
/** What the filters offer, with how many orders each has (all of them, not only the filtered ones). */
export interface OrderChoices {
  channels: Array<{ id: string; label: string; count: number }>
  countries: Array<{ id: string; label: string; count: number }>
  tags: Array<{ id: string; label: string; colour: string | null; count: number }>
}
/**
 * The columns of the list and of its file. `money` = only for a person who may see it; `file` = only in the file, always at its
 * end: the list shows less of a person. `person` = who the buyer is and where they live: only with the right to export buyers.
 */
export const ORDER_COLUMNS = [
  { id: 'number', label: 'Order' }, { id: 'channel', label: 'Channel' }, { id: 'buyer', label: 'Buyer' }, { id: 'country', label: 'Country' }, { id: 'items', label: 'Items' }, { id: 'state', label: 'State' }, { id: 'boughtAt', label: 'Ordered' }, { id: 'shipBy', label: 'Ship by' },
  { id: 'total', label: 'Total' }, { id: 'ships', label: 'Who ships' }, { id: 'tags', label: 'Tags' }, { id: 'tracking', label: 'Tracking' }, { id: 'invoice', label: 'Invoice' }, { id: 'account', label: 'Account' }, { id: 'warehouse', label: 'Warehouse' },
  { id: 'market', label: 'Market', file: true }, { id: 'email', label: 'E-mail', file: true, person: true }, { id: 'city', label: 'City', file: true, person: true }, { id: 'postcode', label: 'Postcode', file: true, person: true },
  { id: 'paidAt', label: 'Paid', file: true }, { id: 'shippedAt', label: 'Shipped', file: true }, { id: 'deliveredAt', label: 'Delivered', file: true }, { id: 'cancelledAt', label: 'Cancelled', file: true }, { id: 'prime', label: 'Prime', file: true },
  { id: 'fees', label: 'Fees', money: true }, { id: 'vat', label: 'VAT', money: true }, { id: 'profit', label: 'Profit', money: true },
] as const satisfies ReadonlyArray<{ id: string; label: string; money?: boolean; file?: boolean; person?: boolean }>
export type OrderColumn = (typeof ORDER_COLUMNS)[number]['id']

// ── The order window: one read for the whole app ────────────────────

export interface WindowStep { id: string; label: string; state: 'done' | 'current' | 'todo'; at: string | null; note?: string }
export type WindowActionId = 'hold' | 'release' | 'ship_anyway' | 'change_size' | 'address' | 'cancel' | 'refund' | 'return' | 'invoice' | 'write'
/** `held` = why the button is grey; null = it can be pressed. */
export type WindowActions = Record<WindowActionId, { held: string | null }>
export interface WindowParcel {
  id: string
  /** "Label printed", "On the way". */
  words: string
  tone: Tone
  carrier: string | null
  tracking: string | null
  trackingUrl: string | null
  warehouse: string | null
  pieces: number
  labelAt: string | null
  shippedAt: string | null
  deliveredAt: string | null
  /** Why it is on hold; null = it is not. */
  heldReason: string | null
  /** What the label cost, in euro cents; only for a person who may see money; null = nobody wrote it down. */
  costCents?: number | null
}
export interface WindowBuyer {
  /** The buyer's page (Buyers); null = the channel does not say who they are (Amazon). */
  id: string | null
  name: string | null
  email: string | null
  phone: string | null
  address: string[]
  country: string | null
  /** A person changed the address in Nexus. */
  addressChanged: boolean
  language: string | null
  /** Other orders of this buyer, all channels; null = nobody can know (Amazon). */
  otherOrders: number | null
  otherReturns: number | null
  /** "Blocked by …", "Check before you ship", "Safe"; null = nobody looked. */
  decision: { id: 'BLOCKED' | 'OLD_MARK' | 'CHECK' | 'SAFE'; words: string; tone: Tone } | null
  company: boolean
  tax: { partitaIva: string | null; codiceFiscale: string | null; codiceDestinatario: string | null; pecEmail: string | null; missing: string[] }
}
export interface WindowPapers {
  invoice: { number: string; issuedAt: string } | null
  /** Why no invoice can be made now; null = it can, or there is one. */
  invoiceHeld: string | null
  /** A person can set the Italian VAT rate of each line (an order of the Italian market, or of eBay); null = not here. */
  lineVat: { /** The rate of a line without one, in percent; null = nobody knows it. */ usual: number | null } | null
  /** The electronic invoice can be made: a company with its VAT number, or a buyer outside Italy; and there is an invoice. */
  xml: boolean
  /** Who stands on the invoice, while it has no number; null = it has one, or this person may not see who the buyers are. */
  buyer: { start: InvoiceBuyer; /** A person typed it. */ typed: boolean; /** Without it no invoice can be made. */ missing: boolean; /** Why nobody knows the name. */ hint: string | null } | null
  creditNotes: Array<{ number: string; at: string; amountCents: number; currency: string }>
}
/** `country`: two letters. An empty text = nobody knows it. */
export interface InvoiceBuyer { name: string; street: string; postalCode: string; city: string; country: string }
export interface WindowReturn { id: string; number: string | null; words: string; tone: Tone; at: string; reason: string | null; paidBackCents: number | null; currency: string; items: Array<{ sku: string; quantity: number }> }
export interface WindowNote { id: string; text: string; pinned: boolean; by: string | null; at: string }
/** One way to send another size. HERE = only Nexus knows it; SHOP = the order itself changes at Shopify. The first is the usual one. */
export interface SizeChangeWay { id: 'HERE' | 'SHOP'; label: string; what: string; warn: string | null }
export interface SizeChangeLine {
  lineId: string
  /** The product that is sent now, and its size; null = Nexus does not know it. */
  productId: string | null
  size: string | null
  /** Only when another size is sent than the buyer ordered: "Ordered 42, 43 is sent". */
  ordered: { sku: string; size: string | null } | null
  /** Why this line cannot change now; null = it can. */
  held: string | null
  /** The last change, when it can be taken back: "Send 42 again". */
  undo: { id: string; words: string; held: string | null } | null
}
/** "Change size" in the order window. The sizes and their pieces stand in `sizes`. */
export interface SizeChangeView {
  /** Why nothing of this order can change now; null = it can. */
  held: string | null
  /** The parcel is picked: the page asks "Is the old size out of the parcel?" before the press (`tookOut`). */
  picked: boolean
  ways: SizeChangeWay[]
  /** Shopify was asked, and the answer is not clear: "Look again". */
  open: { words: string; notSure: boolean; detail: string | null } | null
  lines: SizeChangeLine[]
}

export interface WindowEvent { at: string; words: string; detail: string | null; who: string | null; tone: Tone }

export interface OrderWindowData {
  readAt: string
  row: AllOrdersRow
  /** Every line, not only the first three. */
  lines: OrderLine[]
  /** What stands between the lines and the total, in cents of the order's money; null = the channel sent no total. */
  between: { discount: number; shipping: number; other: number } | null
  /** Every reason it waits, the most important first; empty = nothing stops it. */
  needs: Need[]
  steps: WindowStep[]
  actions: WindowActions
  /** It lies in the trash: no list and no ship queue shows it. */
  inTrash: boolean
  buyer: WindowBuyer
  /** The chats about this order; null = this person may not read them. */
  chats: Array<{ id: string; words: string; tone: Tone; lastAt: string }> | null
  parcels: WindowParcel[]
  /** The order is cancelled, but its label was bought and stays paid: how many, what they cost in euro cents (`cents` null = not known), and for how many the carrier has not said yet if the money comes back (`open`). null = none; left out for a person who may not see money. */
  paidLabel?: { labels: number; cents: number | null; open: number } | null
  /** All sizes of what was ordered, with their stock; empty = no sizes, or it has left. */
  sizes: SizeStockView[]
  /** Another size: per line what was ordered, what is sent, and what a press can do. */
  sizeChange: SizeChangeView
  papers: WindowPapers
  returns: WindowReturn[]
  notes: WindowNote[]
  notRead: string[]
}
