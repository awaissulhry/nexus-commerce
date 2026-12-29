/**
 * Messages — the contract between the API and the page: what a chat, a message, the write box, the order beside it, a
 * channel's health, an automatic rule and a saved answer look like on the wire, and the words the page says for each
 * state. Types and words only; the rules live beside it: message-check.ts (may this text go?), message-privacy.ts (what
 * leaves for an AI), message-clock.ts, message-language.ts, size-answer.ts, size-steps.ts, copy-for-ai.ts.
 *
 * Every time is an ISO string in UTC. A state is always a code plus words: never build a rule on the words.
 */
import type { CopyContext } from './copy-for-ai.js'
import type { MessageLanguage } from './message-language.js'
import type { SizeAnswerKind } from './size-answer.js'
import type { SizeStepId, SizeSteps } from './size-steps.js'

export type Tone = 'danger' | 'warning' | 'success' | 'info' | 'neutral'

// ── Channels and routes ─────────────────────────────────────────────

export const MESSAGE_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE', 'MANUAL', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP'] as const
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number]
export const CHANNEL_NAMES: Record<MessageChannel, string> = {
  AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Own order', INSTAGRAM: 'Instagram', MESSENGER: 'Messenger', WHATSAPP: 'WhatsApp',
}
export const channelName = (channel: string): string => (CHANNEL_NAMES as Record<string, string>)[channel] ?? channel

/** How a message travels. ETSY lets nobody answer from outside, and into WHATSAPP Nexus cannot send yet: the page copies the text and a person says "I sent it". */
export const MESSAGE_ROUTES = ['EMAIL', 'AMAZON', 'AMAZON_MAIL', 'EBAY', 'ETSY', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP'] as const
export type MessageRoute = (typeof MESSAGE_ROUTES)[number]
export const ROUTE_WORDS: Record<MessageRoute, string> = {
  EMAIL: 'Goes by e-mail from your shop address',
  AMAZON: 'Goes to Amazon as an official question about the order',
  AMAZON_MAIL: 'Goes by e-mail through Amazon',
  EBAY: 'Goes into eBay Messages',
  ETSY: 'Etsy lets nobody answer from outside: copy the text, then paste it in Etsy',
  INSTAGRAM: 'Goes into Instagram',
  MESSENGER: 'Goes into Messenger',
  WHATSAPP: 'Nexus cannot send into WhatsApp yet: copy the text, then paste it in WhatsApp',
}

/**
 * One line with ONE switch on Messages › Settings, "Answers from Nexus go out": Off or On, per business, born Off. Amazon has two routes
 * and one switch. Etsy and WhatsApp have none: nobody answers there from Nexus.
 */
export const MESSAGE_WAYS = ['AMAZON', 'EBAY', 'EMAIL', 'INSTAGRAM', 'MESSENGER'] as const
export type MessageWay = (typeof MESSAGE_WAYS)[number]
export const WAY_NAMES: Record<MessageWay, string> = { AMAZON: 'Amazon', EBAY: 'eBay', EMAIL: 'Your own shop, by e-mail', INSTAGRAM: 'Instagram', MESSENGER: 'Messenger' }

/** Messages › Settings, "Answers from Nexus go out": one line per channel. */
export interface WayView {
  way: MessageWay
  name: string
  isOn: boolean
  /** Who switched it on or off last: a person on the page, or a line on the server (no person, no time). null = nobody yet. */
  by: 'PERSON' | 'SERVER' | null
  at: string | null
  person: string | null
  /** What is true now, in one or two short sentences. */
  words: string
  /** Why it cannot be switched on now; null = it can. */
  held: string | null
  /** Where the thing that is missing is put right. */
  fix: { words: string; href: string } | null
}
/** What starts when a channel is switched on, and what stays where it is: the window asks with these lines before the yes. */
export interface WayAskLine { id: string; words: string; tone: 'plain' | 'warning' }
export interface WayAsk { way: MessageWay; name: string; held: string | null; starts: WayAskLine[]; stays: WayAskLine[]; readAt: string }

// ── States ──────────────────────────────────────────────────────────

export const MESSAGE_STATUSES = ['DRAFT', 'QUEUED', 'SENDING', 'SENT', 'FAILED', 'SUPPRESSED', 'DRY_RUN', 'UNKNOWN', 'RECEIVED', 'PENDING'] as const
export type MessageStatus = (typeof MESSAGE_STATUSES)[number]
/** What the page says for each state. Never "Delivered": no channel tells us that. */
export const STATUS_WORDS: Record<MessageStatus, { words: string; tone: Tone }> = {
  DRAFT: { words: 'Draft', tone: 'neutral' },
  QUEUED: { words: 'Goes out in a few seconds', tone: 'info' },
  SENDING: { words: 'Sending', tone: 'info' },
  SENT: { words: 'Sent', tone: 'success' },
  FAILED: { words: 'Not sent', tone: 'danger' },
  SUPPRESSED: { words: 'Not sent: the buyer wants no mails', tone: 'warning' },
  DRY_RUN: { words: 'Not sent: sending is off', tone: 'warning' },
  UNKNOWN: { words: 'Not sure it went out', tone: 'danger' },
  RECEIVED: { words: '', tone: 'neutral' },
  PENDING: { words: 'Not sure it went out', tone: 'danger' },
}
export const READ_BY_BUYER = 'Read by the buyer'

export type ThreadKind = 'BUYER' | 'SYSTEM' | 'SPAM'
export type ThreadState = 'TO_ANSWER' | 'WAITING' | 'DONE'
export type DoneAs = 'ANSWERED' | 'NOTHING_TO_DO' | 'DONE'
export const DONE_WORDS: Record<DoneAs, string> = { ANSWERED: 'Answered', NOTHING_TO_DO: 'Nothing to do', DONE: 'Done' }

export const MESSAGE_TOPICS = ['DELIVERY', 'SIZE', 'PROBLEM', 'RETURN', 'QUESTION', 'INVOICE', 'ADDRESS', 'CANCEL', 'THANKS'] as const
export type MessageTopic = (typeof MESSAGE_TOPICS)[number]
export const TOPIC_WORDS: Record<MessageTopic, { words: string; tone: Tone }> = {
  DELIVERY: { words: 'Delivery', tone: 'warning' },
  SIZE: { words: 'Size', tone: 'info' },
  PROBLEM: { words: 'Problem', tone: 'danger' },
  RETURN: { words: 'Return', tone: 'warning' },
  QUESTION: { words: 'Question', tone: 'neutral' },
  INVOICE: { words: 'Invoice', tone: 'neutral' },
  ADDRESS: { words: 'Address', tone: 'info' },
  CANCEL: { words: 'Wants to cancel', tone: 'warning' },
  THANKS: { words: 'Says thanks', tone: 'success' },
}

/** The places of the list. The last two stand inside "All". */
export const THREAD_VIEWS = ['answer', 'waiting', 'drafts', 'done', 'all', 'notices', 'deleted'] as const
export type ThreadView = (typeof THREAD_VIEWS)[number]
export const THREAD_VIEW_WORDS: Record<ThreadView, string> = {
  answer: 'To answer', waiting: 'Waiting', drafts: 'Drafts', done: 'Done', all: 'All', notices: 'Not from buyers', deleted: 'Deleted',
}
export const THREAD_SORTS = ['urgent', 'newest', 'oldest'] as const
export type ThreadSort = (typeof THREAD_SORTS)[number]

/** The buyer of a chat whose name was cleaned by the 30-day rule. */
export const NAME_DELETED = 'Buyer (name deleted)'

/** Why a press is refused: `{ error: words, code }`. */
export const REFUSAL_WORDS = {
  BAD_INPUT: 'Something in this request is not right.',
  NOT_FOUND: 'This chat is not here. It may be deleted, or it belongs to another business.',
  NEW_MESSAGE: 'The buyer wrote again. Read it, then send.',
  SENDING_ALREADY: 'A message to this buyer is on its way. Wait a moment, then send this one.',
  PURGED: 'The address is deleted (Amazon’s rule). Open the chat on Amazon.',
  CHECK: 'This text cannot go out yet.',
  HELD: 'This cannot be sent from here.',
  TOO_LATE: 'Too late: the message is already on its way.',
  NOT_SURE: 'Nexus is not sure whether this message went out. Look at the channel first, then say so here.',
  NOT_FAILED: 'This message can be sent again only when it surely did not go out.',
  VERSION: 'Somebody changed this in the meantime. It is read again now.',
  NAME: 'Another one has this name already.',
  SHORTCUT: 'Another answer has this short word already.',
  AI_OFF: 'The AI is switched off or has no key. Copy the chat instead.',
  BUDGET: 'The AI money for this period is used up.',
  AI_FAILED: 'The AI gave no usable text. Try again, or write it yourself.',
  STORAGE_OFF: 'File storage is not set up.',
  TOO_BIG: 'The file is bigger than 10 MB.',
  FILE_KIND: 'Only pictures, PDF, DOC and TXT files can be sent.',
  SWITCH_OFF: 'The server switch for this is off.',
  NOT_READY: 'This part is not ready yet.',
} as const
export type RefusalCode = keyof typeof REFUSAL_WORDS

// ── The list ────────────────────────────────────────────────────────

export type ClockKind = 'SCORE' | 'WINDOW' | 'GOAL'
export interface ClockView { answerBy: string; kind: ClockKind; tone: Tone; words: string }
export interface PersonView { id: string; name: string }

export interface ThreadRow {
  id: string
  channel: string
  marketplace: string | null
  /** "IT", "DE" … for the channel mark; null when the channel does not say. */
  market: string | null
  kind: ThreadKind
  state: ThreadState
  /** The buyer as the page may show them; "Buyer" when Nexus does not know a name, `NAME_DELETED` when it was cleaned. */
  buyer: string
  /** The newest words, at most 160 signs, and the same in English when they are not. */
  words: string
  wordsEn: string | null
  /** Who wrote these newest words. */
  lastFrom: 'BUYER' | 'US'
  language: string | null
  lastAt: string
  unread: number
  hasFailed: boolean
  hasDraft: boolean
  snoozedUntil: string | null
  assignedTo: PersonView | null
  topic: MessageTopic | null
  /** The one mark on the row beside the channel. */
  tag: { words: string; tone: Tone } | null
  /** What is still open here: "Wants size L", "Wants to cancel". Closing the chat takes the last warning about it away, so the page asks first. */
  waits?: string | null
  clock: ClockView | null
  /** In place of a clock: "Asked 11 h ago", "Ready to send", "Done yesterday" is the page's; null = show the time. */
  order: { id: string; number: string } | null
  image: string | null
  productName: string | null
  doneAs: DoneAs | null
  deleted: boolean
  version: number
}

export type ThreadCounts = Record<ThreadView, number> & {
  /** Chats to answer whose clock is red (the red mark in the menu). */
  red: number
}
export interface WeekNumbers {
  /** Answers of the last 7 days. */
  answered: number
  /** Middle time from the buyer's message to our answer, in minutes; null = nothing answered. */
  middleMinutes: number | null
}
export interface ThreadList { rows: ThreadRow[]; next: string | null; counts: ThreadCounts; week: WeekNumbers; readAt: string }

// ── One chat ────────────────────────────────────────────────────────

export interface MessageFileView {
  id: string
  name: string
  mime: string | null
  bytes: number | null
  from: 'BUYER' | 'US'
  /** Where the page reads it (`/api/messages/files/<id>`); null = the channel deleted it. */
  href: string | null
}

export interface MessageView {
  id: string
  /** buyer = left, us = right, channel = a notice in the middle. */
  side: 'buyer' | 'us' | 'channel'
  author: string
  at: string
  status: MessageStatus
  /** Under our own messages; null under the buyer's. */
  state: { words: string; tone: Tone } | null
  body: string
  bodyEn: string | null
  bodyEnBy: 'AI' | 'PERSON' | null
  language: string | null
  route: MessageRoute
  /** The automatic rule's name ("Size check"), Claude, or null for a person. */
  by: { kind: 'PERSON' | 'RULE' | 'CLAUDE'; name: string | null }
  files: MessageFileView[]
  /** While it can be undone: until when, by the server's clock. */
  undoUntil: string | null
  /** What went wrong, for the red note under the message. */
  failed: {
    code: string | null
    /** The channel's own words. */
    channelWords: string | null
    /** May "Send again" be pressed (it surely did not go out)? */
    canSendAgain: boolean
    /** Does a person have to say whether it went out? */
    needsYesOrNo: boolean
  } | null
  action: { kind: string; words: string; done: boolean } | null
  /** A draft: may it be changed and sent. */
  isDraft: boolean
}

export interface ComposerDraft { messageId: string; text: string; textEn: string | null; language: string; by: 'PERSON' | 'RULE' | 'CLAUDE'; updatedAt: string; files?: MessageFileView[]
  /** The step of the size card a person had picked for these words, and what an undone message would have done. */
  step?: SizeStepId | null; action?: MessageAction | null }

export interface ComposerState {
  route: MessageRoute
  /** "Goes into eBay Messages". */
  way: string
  /** "no outside links, phone, e-mail". */
  rule: string
  max: number
  files: { max: number; words: string; held: string | null }
  language: MessageLanguage | string
  languageName: string
  /** The buyer reads English: one box is enough. */
  english: boolean
  /** Does Send reach the buyer today? false = the button says why BEFORE the press. */
  live: boolean
  /** Why Send is grey; null = it may be pressed. */
  held: string | null
  heldCode: 'SENDING_OFF' | 'NO_ADDRESS' | 'PURGED' | 'OPTED_OUT' | 'WINDOW_OVER' | 'READ_ONLY' | 'CHANNEL_FORBIDS' | 'NO_RIGHT' | 'NOT_CONNECTED' | null
  /** Etsy: copy the text and open the channel; a person then says "Yes, I sent it". */
  copyOnly: boolean
  /** The chat (or the order) on the channel's own page; null = no such page is known. */
  open: { words: string; url: string } | null
  draft: ComposerDraft | null
  /** Give it back with the send: a newer message of the buyer then stops it. */
  seenMessageId: string | null
  /** Why "Draft with Claude" and the translation are grey, in one sentence; null = they work. */
  ai?: { draft: string | null; translate: string | null }
  /** The order's own numbers (order, parcel, item): the check of the text never takes them for a phone number. */
  keep?: string[]
}

export interface OrderCandidate { orderId: string; number: string; at: string | null; words: string }

export interface OrderLineView {
  id: string
  productId: string | null
  sku: string
  name: string
  image: string | null
  colour: string | null
  size: string | null
  quantity: number
}
/** A button of the order: `held` = grey, with the reason beside it. */
export interface ActionState { held: string | null }
export interface OrderView {
  id: string
  number: string
  /** The number the buyer knows ("#1499"), when the channel's own one is another. */
  buyerNumber?: string
  channel: string
  marketplace: string | null
  status: string
  statusWords: { words: string; tone: Tone }
  orderedAt: string | null
  total: { amount: string; currency: string }
  lines: OrderLineView[]
  ships: 'US' | 'AMAZON'
  shipsWords: string
  shipBy: { at: string; tone: Tone } | null
  shippedAt: string | null
  deliveredAt: string | null
  tracking: { number: string; carrier: string | null; url: string | null } | null
  /** The parcel waits: why, and when it ends by itself; `until` null = only when a person releases it. */
  wait: { kind: string | null; reason: string | null; until: string | null; stopsParcel: boolean } | null
  hasLabel: boolean
  /** Refunds and returns in words ("Return asked", "€54.90 paid back"). */
  notes: { words: string; tone: Tone }[]
  actions: Record<'hold' | 'release' | 'cancel' | 'address' | 'tracking' | 'refund' | 'return', ActionState>
}

export interface SizeCell {
  size: string
  productId: string
  sku: string
  /** Free pieces in our own warehouses. */
  here: number
  /** Free pieces at Amazon: never editable. null = this product has no Amazon stock. */
  amazon: number | null
  /** Pieces on the way to us. */
  coming: number
  ordered: boolean
  wanted: boolean
}
export interface SizeStockView {
  productId: string
  name: string
  colour: string | null
  cells: SizeCell[]
  /** "1 M is kept for this order." */
  kept: string | null
  /** cm rows, one value per cell: [97, 102] = 97 to 102. */
  measures: { key: string; label: string; values: ([number, number] | null)[] }[]
  /** Where the cm come from; null = there is no size table ("No size table. Add it"). */
  measuresFrom: 'OWN' | 'GARMENT' | null
}
export interface EarlierView { kind: 'ORDER' | 'CHAT'; id: string; words: string; at: string | null; amount: string | null; state: { words: string; tone: Tone } }
export interface NoteView { id: string; by: string; at: string; text: string; pinned: boolean }

export interface OrderPanelView {
  order: OrderView | null
  /** The chat may be about one of these; a person picks (POST /threads/state, change "link"). */
  candidates: OrderCandidate[]
  sizes: SizeStockView | null
  /** "2 orders, no returns", or why Nexus cannot know. */
  buyer: { words: string; earlier: EarlierView[] }
  notes: NoteView[]
}

export interface ThreadHead extends ThreadRow {
  subject: string | null
  languageName: string
  /** "Italy", and its clock: the page shows "09:12 in Italy". Only the market is known, never the buyer's town. */
  place: { words: string; timeZone: string } | null
  orderBasis: 'CHANNEL' | 'NUMBER' | 'ONLY_ONE' | 'PERSON' | null
  /** Set when the 30-day rule took the person out of the chat. */
  purgedAt: string | null
  /** More messages than the page got. */
  hasEarlier: boolean
}

/** The card on top of a chat after a size question: what the buyer wants, and what this channel lets us do. */
export interface SizeCardView extends SizeSteps {
  kind: SizeAnswerKind
  ordered: string
  wanted: string | null
  /** The product of the wanted size, for a step that changes the size (`SendRequest.change`). */
  wantedProductId: string | null
  /** Who read it: a word rule, the AI, or a person said so. */
  by: 'RULE' | 'AI' | 'PERSON'
  /** Which AI ("Claude"), when an AI read it. */
  readBy?: string | null
  /** One piece of the wanted size kept for 24 hours. `until` = it is kept now; `held` = why it cannot be; null = no size is named. */
  keep?: { until: string | null; held: string | null } | null
  product: string
  image: string | null
  /** Free pieces of the wanted size here; null = no size is named. */
  here: number | null
  picked: SizeStepId | null
}

export interface ThreadDetail {
  thread: ThreadHead
  messages: MessageView[]
  composer: ComposerState
  card: SizeCardView | null
  panel: OrderPanelView
  /** For "Copy chat for AI" and the copy button of one message: every word without the person (copy-for-ai.ts, `copyText`). */
  copy: CopyContext
}

// ── Live ────────────────────────────────────────────────────────────

/** What GET /api/messages/events sends: hints without words or names; the page reads again. */
export type MessageLiveEvent =
  | { type: 'message.received'; threadId: string; channel: string; marketplace?: string | null; ts: number }
  | { type: 'message.thread.changed'; threadId: string; ts: number }
  | { type: 'message.writing'; threadId: string; userId: string; ts: number }
  | { type: 'ping'; ts: number }

// ── Changing a chat ─────────────────────────────────────────────────

export type ThreadChange =
  | { change: 'read' | 'unread' | 'done' | 'nothing' | 'open' }
  | { change: 'snooze'; until: string | null }
  | { change: 'assign'; userId: string | null }
  | { change: 'topic'; topic: MessageTopic | null }
  | { change: 'link'; orderId: string | null }
export interface ThreadChangeAnswer {
  done: string[]
  skipped: { id: string; words: string }[]
  /** Send it back to POST /threads/state to put everything back (the page's Undo). */
  undo: { items: { id: string; fields: Record<string, unknown> }[] } | null
}

export interface SendRequest {
  text: string
  textEn?: string | null
  language: string
  seenMessageId?: string | null
  fileIds?: string[]
  templateId?: string | null
  action?: MessageAction | null
  /** CHANGE_SIZE only: the product of the size that is sent instead, as the card showed it (`wantedProductId`). */
  change?: { toProductId: string } | null
  draftId?: string | null
  /** "Copy and answer on the channel": nothing is sent; a person then says whether they sent it (POST …/resolve). */
  copied?: boolean
}
export type MessageAction = 'RELEASE' | 'CANCEL_ORDER' | 'CHANGE_SIZE'
export const ACTION_WORDS: Record<MessageAction, string> = { RELEASE: 'Releases the parcel', CANCEL_ORDER: 'Cancels the order', CHANGE_SIZE: 'Changes the size in the order' }

// ── Channels (Settings and the band) ────────────────────────────────

/** INSTAGRAM_API, MESSENGER_API: read at Meta for the account and the Page this business chose. WHATSAPP_API: Meta tells us each message; nothing can be read back there. */
export type SourceKind = 'AMAZON_MAIL' | 'ETSY_MAIL' | 'SHOP_MAIL' | 'EBAY_API' | 'INSTAGRAM_API' | 'MESSENGER_API' | 'WHATSAPP_API'
export interface HealthView { id: string; name: string; tone: Tone | 'locked'; words: string; steps: { id: string; words: string; done: boolean }[] }
export interface SourceView {
  id: string
  kind: SourceKind
  connectionId: string | null
  label: string
  markets: string[]
  address: string | null
  sendingAddress: string | null
  isOn: boolean
  lastInAt: string | null
  lastReadAt: string | null
  health: HealthView
  /** "AMAZON", for the channel mark; and the place in words ("Italy", "all markets"). */
  channel?: string
  place?: string
  /** Reading: the short words ("Live", "By mail"), a longer line, and whether it works now. */
  read?: { words: string; detail: string; live: boolean }
  /** Answering: the same; `locked` = the channel lets nobody answer from outside. */
  send?: { words: string; detail: string; locked: boolean }
  /** What is wrong, in one sentence; null = nothing. */
  why?: string | null
  /** What a person (or Nexus) still has to do, in order; `copy` = a value to copy (our address). */
  steps?: { id: string; words: string; copy: string | null; done: boolean; by: 'PERSON' | 'NEXUS' }[]
  /** The one button of the row; `held` = why it is grey. SETUP: a connected account without a reading address (`id` starts with "new:"). */
  action?: { kind: 'TEST' | 'CONNECT' | 'OPEN' | 'SETUP'; words: string; url: string | null; held: string | null } | null
  testAskedAt?: string | null
  testOkAt?: string | null
}

// ── Automatic ───────────────────────────────────────────────────────

export type RuleKind = 'SIZE_CHECK' | 'ADDRESS_CHECK' | 'ORDER_RECEIVED' | 'AFTER_DELIVERY'
export const RULE_KIND_WORDS: Record<RuleKind, string> = { SIZE_CHECK: 'Size check', ADDRESS_CHECK: 'Address check', ORDER_RECEIVED: 'Order received', AFTER_DELIVERY: 'After delivery: is all well?' }
export const RULE_KINDS: readonly RuleKind[] = ['SIZE_CHECK', 'ADDRESS_CHECK', 'ORDER_RECEIVED', 'AFTER_DELIVERY']
/** What no rule may do on a channel, in words; a channel that is not named here may be ticked. */
export const RULE_FORBIDS: Record<RuleKind, Partial<Record<MessageChannel, string>>> = {
  SIZE_CHECK: { ETSY: 'Etsy takes one text for the whole shop. Copy it into Etsy once.' },
  ADDRESS_CHECK: { AMAZON: 'Nexus does not see the address of an Amazon order.', ETSY: 'Etsy lets nobody write from outside.' },
  ORDER_RECEIVED: { AMAZON: 'Amazon forbids it: Amazon sends its own mail.', ETSY: 'Etsy lets nobody write from outside.' },
  AFTER_DELIVERY: { AMAZON: 'Amazon forbids it.', ETSY: 'Etsy lets nobody write from outside.' },
}
export const RULE_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
export type AutomationMode = 'OFF' | 'DRAFT' | 'SEND'

/** Where a text stands, the nearest first: this product, its line, its family, its type, all products. */
export type TextLevel = 'PRODUCT' | 'LINE' | 'FAMILY' | 'TYPE' | 'ALL'
export type TextState = 'OWN' | 'FAMILY' | 'TYPE' | 'GENERAL' | 'OLD' | 'MISSING' | 'NEVER'
export const TEXT_STATE_WORDS: Record<TextState, { words: string; help: string }> = {
  OWN: { words: 'Own', help: 'This product has its own words in this language.' },
  FAMILY: { words: 'Family', help: 'It uses the words of its family.' },
  TYPE: { words: 'Type', help: 'It uses the words of its product type.' },
  GENERAL: { words: 'General', help: 'It uses the general words.' },
  OLD: { words: 'Old', help: 'The words it was translated from have changed since. Read it again.' },
  MISSING: { words: 'Missing', help: 'No words in this language: nobody is asked in it.' },
  NEVER: { words: 'Never', help: 'You said: never ask about this product.' },
}
/** The parts of a text that Nexus fills from the order: "{size}". */
export const RULE_PARTS = ['first name', 'product', 'colour', 'size', 'size help', 'answer until', 'order number', 'missing part'] as const
export type RulePart = (typeof RULE_PARTS)[number]
export const RULE_PART_WORDS: Record<RulePart, string> = {
  'first name': 'First name', product: 'Product', colour: 'Colour', size: 'Size', 'size help': 'Size help', 'answer until': 'Answer until', 'order number': 'Order number', 'missing part': 'What is missing',
}
/** The parts each kind of message can fill. */
export const PARTS_OF_KIND: Record<RuleKind, readonly RulePart[]> = {
  SIZE_CHECK: ['first name', 'product', 'colour', 'size', 'size help', 'answer until'],
  ADDRESS_CHECK: ['first name', 'missing part', 'answer until', 'order number'],
  ORDER_RECEIVED: ['first name', 'product', 'order number'],
  AFTER_DELIVERY: ['first name', 'product', 'order number'],
}
export interface RuleScope { all: boolean; types: string[]; familyIds: string[]; lineIds: string[]; productIds: string[]; never: string[] }
export interface RuleView {
  id: string
  kind: RuleKind
  name: string
  isOn: boolean
  mode: 'INHERIT' | 'DRAFT' | 'SEND'
  channels: string[]
  markets: string[]
  startsAt: 'PAID' | 'ADDRESS_GAP' | 'DELIVERED'
  delayMinutes: number
  scope: RuleScope
  twoSizes: boolean
  waitHours: number | null
  onSilence: 'SHIP' | 'TELL_ME'
  skipWhen: string[]
  sendFrom: number
  sendTo: number
  dailyCap: number
  version: number
  /** The last 30 days; null = "Not known yet". */
  numbers: { sent: number; answered: number; changed: number | null }
  /** Returns for a wrong size, in percent of the orders: before the first question, and of the orders that were asked. null = under 20 orders. */
  returns?: { before: number | null; after: number | null }
  /** How many product lines it covers now, and the names of what was picked ("Outerwear"). */
  products?: number
  covers?: string[]
  /** Lines × languages without words. */
  missing?: number
  /** Only while the page says "Sends by itself": does this message go by itself, and since when? No = it makes drafts, and why. */
  alone?: { yes: boolean; at: string | null; words: string }
}
/** What a rule window sends (PATCH, POST, and the test run of an unsaved rule). */
export type RuleInput = Partial<Pick<RuleView, 'name' | 'isOn' | 'mode' | 'channels' | 'markets' | 'delayMinutes' | 'scope' | 'twoSizes' | 'waitHours' | 'onSilence' | 'skipWhen' | 'sendFrom' | 'sendTo' | 'dailyCap'>>
export interface RunView {
  id: string
  kind: RuleKind
  rule: string
  orderId: string
  orderNumber: string
  threadId: string | null
  channel: string
  marketplace: string | null
  buyer: string
  product: string | null
  state: 'PLANNED' | 'DRAFT' | 'SENT' | 'SKIPPED' | 'REFUSED'
  at: string | null
  words: string
  reason: string | null
  answer: 'RIGHT' | 'OTHER' | 'UNCLEAR' | null
  answerSize: string | null
  tone?: Tone
  messageId?: string | null
  /** While it waits for a yes: until when it still makes sense. */
  lastMoment?: string | null
  /** It goes, or went, to the buyer by itself: nobody pressed Send. */
  alone?: boolean
}
export interface AutomationView {
  state: {
    mode: AutomationMode; pausedAt: string | null; pausedBy: string | null; sendYesAt: string | null
    /** Why nothing is planned although the page says "on" (the server's own switch is off); null = it runs. */
    engineHeld?: string | null
    /** Why "Sends by itself" cannot be chosen; null = it can. */
    sendHeld?: string | null
    /** Why the AI buttons are grey; null = they work. */
    aiHeld?: string | null
    /** Does Send reach a buyer today? */
    sendingOn?: boolean
    /** Why Nexus paused itself; null = a person paused it, or it is not paused. */
    pausedWhy?: string | null
    /** The page was set to this before, but it never ran. It is Off until somebody chooses again. */
    asleep?: AutomationMode | null
    /** Messages by themselves today, and the most for one day. */
    today?: { sent: number; most: number; refused: number }
    /** Channels of the messages that are on, whose switch in Messages › Settings is Off: there everything stays a draft. */
    shut?: string[]
    /** Is this person an owner? Only an owner lets messages go by themselves. */
    isOwner?: boolean
  }
  rules: RuleView[]
  runs: { next: RunView[]; sent: RunView[]; notSent: RunView[] }
  /** All of the last 30 days, also the ones past the lists above. */
  counts?: { next: number; drafts: number; sent: number; notSent: number }
  /** The review request lives in Reviews; here it is only shown. null = there is none. */
  review?: { isOn: boolean; sent: number } | null
  /** What a rule can be about: the product types and families, with their number of product lines. */
  choices?: { types: { id: string; name: string; lines: number }[]; families: { id: string; name: string; lines: number }[] }
}

/** The window before "Sends by itself": each message with the last drafts it wrote. An owner reads them and ticks. */
export interface SendAskDraft { id: string; buyer: string; channel: string; marketplace: string | null; product: string | null; language: string; text: string; textEn: string | null; at: string; /** What a person did with it. */ end: string; tone: Tone }
export interface SendAskKind {
  id: string
  name: string
  /** Changes when the message or its words change: the yes is for what stands here. */
  stamp: string
  isOn: boolean
  /** It goes by itself already. */
  yes: boolean
  /** Why it cannot be ticked; null = it can. */
  held: string | null
  /** How many it wrote in the last 7 days, how many of the last 30 days a person sent as they were, sent changed, or stopped. */
  week: number
  sent: number
  changed: number
  stopped: number
  /** "Between 8:00 and 21:00 on the buyer's clock". */
  hours: string
  /** The channels it is for; `open` = answers go out there. */
  channels: { name: string; open: boolean }[]
  drafts: SendAskDraft[]
}
export interface SendAsk { kinds: SendAskKind[]; most: number; mostEver: number; waiting: number; refusals: number; held: string | null; readAt: string }

/** One line of "Texts per product": the general text, or a product line. */
export interface TextsRow { level: 'ALL' | 'LINE' | 'PRODUCT'; targetId: string; name: string; sub: string; type: string | null; familyId: string | null; image: string | null; states: Record<MessageLanguage, TextState>; sent: number | null; never: boolean }
/** One language as the window sends it: null = take the own words away; `seen` = "I read it, it is still right". */
export type TextChange = { text: string; by?: 'AI' | 'PERSON'; fromLanguage?: MessageLanguage | null; seen?: boolean } | null
export interface TextsView {
  /** "new:SIZE_CHECK" while nobody changed this message yet; a save answers with the real id. */
  ruleId: string
  kind: RuleKind
  rows: TextsRow[]
  /** Rows with a Missing or Old text. */
  todo: number
  /** Lines past the ones the table shows. */
  more: number
}
/** The texts of one line at every level, for its window. `version` guards the save. */
export interface TextWindowView {
  row: TextsRow
  levels: { level: TextLevel; targetId: string; name: string; texts: SavedTexts; never: boolean; old: MessageLanguage[]; changedAt: string | null; changedBy: string | null; version: string }[]
  orders: PreviewOrder[]
  numbers: { sent: number; changed: number | null; before: number | null; after: number | null }
}
export interface PreviewOrder { id: string; words: string; channel: string; market: string | null; language: MessageLanguage }
export interface PreviewView {
  order: PreviewOrder | null
  shop: string
  text: string
  textEn: string | null
  /** Parts it could not fill. */
  missing: string[]
  checks: { channel: string; ok: boolean; words: string }[]
}

export interface TestRunOrder { orderId: string; number: string; buyer: string; channel: string; market: string | null; product: string | null; asked: boolean; words: string }
export interface TestRunView {
  /** Open orders of the last 7 days that were looked at. */
  looked: number
  asked: number
  orders: TestRunOrder[]
  /** One order as a time line. */
  example: { buyer: string; product: string | null; paidAt: string; askAt: string; waitUntil: string | null; shipBy: string | null } | null
}

// ── Saved answers, settings, size tables ────────────────────────────

/** One language of a saved text; `from` = the hash of the text it was translated from (another hash now = "old"). */
export interface SavedText { text: string; by?: 'AI' | 'PERSON'; at?: string; from?: string | null }
export type SavedTexts = Partial<Record<MessageLanguage, SavedText>>
export interface TemplateView {
  id: string
  name: string
  topic: MessageTopic | null
  shortcut: string | null
  texts: SavedTexts
  channels: string[]
  usedCount: number
  /** Used in the last 30 days. */
  used30: number
  lastUsedAt: string | null
  /** Channels whose rules refuse this text, with the reason. */
  refusedBy: { channel: string; words: string }[]
  version: number
  /** Languages whose words are older than the words they were translated from. */
  old?: MessageLanguage[]
}

export interface MessageSettingsView {
  goals: Partial<Record<MessageChannel, number>>
  redBeforeHours: number
  /** Who answers a topic; ALL = every chat no other line fits. */
  owners: { topic: MessageTopic | 'ALL'; userId: string }[]
  signatureOn: boolean
  signature: string | null
  keepMonths: number
  translateIn: boolean
  version: number
}

export type SizeTableLevel = 'PRODUCT' | 'LINE' | 'FAMILY' | 'TYPE'
/** Body sizes in cm: { measures: ["chest"], sizes: [{ name: "M", chest: [97, 102] }] }. */
export interface BodySizeMeasures { measures: string[]; sizes: ({ name: string } & Record<string, string | [number, number] | undefined>)[] }
export interface SizeTableView { id: string; level: SizeTableLevel; targetId: string; name: string; measures: BodySizeMeasures; version: number }
