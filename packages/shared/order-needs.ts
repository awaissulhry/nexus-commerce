/**
 * Why an order waits, how urgent it is, and the button that moves it on: the ONE place with these rules and words. Orders ›
 * Needs you, All orders, the order window and Today all ask here. Pure: the API reads the facts (order-facts.ts), nothing is
 * read or written here.
 *
 * An order can have several reasons. They come back in the order a person should take them: a parcel that must not leave
 * (cancel, blocked buyer, wrong size, risky buyer) before one that cannot leave (no stock), before a question, before a paper. The first is
 * the reason of its row; the numbers on the chips count that one, so they add up to "All".
 *
 * `turn`: YOU = a person has to do something. OTHERS = the buyer, the channel or a time decides, and it goes on by itself:
 * counted apart, never in the red number. A wait that ends within a day turns to YOU: that is the last moment to act.
 */
import { durationWords } from './message-clock.js'
import type { Tone } from './messages.js'

const HOUR = 3_600_000
export const LAST_DAY_MS = 24 * HOUR

export type NeedKind =
  | 'AMAZON_STILL_SHIPS' | 'CANCELLED_BUT_SHIPPED' | 'CANCEL_NOT_SURE' | 'CHANGE_NOT_SURE' | 'BUYER_CANCELS' | 'WANTS_SIZE' | 'BLOCKED_BUYER' | 'RISKY_BUYER' | 'OLD_MARK' | 'NO_STOCK' | 'NO_PRODUCT' | 'LABEL_PROBLEM' | 'NOT_SENT' | 'BUYER_WROTE' | 'ON_HOLD'
  | 'ADDRESS' | 'CUSTOMS' | 'TAX_CODE' | 'TWO_SIZES' | 'SIZE_ASKED' | 'ADDRESS_ASKED' | 'CANCEL_ASKED' | 'HELD_UNTIL' | 'PUT_ASIDE'

/** The chips of Needs you, in their order. Several kinds can share a chip. */
export const NEED_CHIPS: ReadonlyArray<{ id: string; label: string; kinds: readonly NeedKind[] }> = [
  { id: 'stock', label: 'No stock', kinds: ['NO_STOCK', 'NO_PRODUCT'] }, { id: 'wrote', label: 'Buyer wrote', kinds: ['BUYER_WROTE', 'NOT_SENT'] }, { id: 'size', label: 'Another size', kinds: ['WANTS_SIZE', 'CHANGE_NOT_SURE'] }, { id: 'cancel', label: 'Cancel', kinds: ['AMAZON_STILL_SHIPS', 'BUYER_CANCELS', 'CANCEL_NOT_SURE', 'CANCEL_ASKED'] },
  { id: 'two', label: 'Two sizes', kinds: ['TWO_SIZES'] }, { id: 'asked', label: 'No answer yet', kinds: ['SIZE_ASKED', 'ADDRESS_ASKED'] }, { id: 'risk', label: 'Risky buyer', kinds: ['RISKY_BUYER', 'BLOCKED_BUYER', 'OLD_MARK'] }, { id: 'hold', label: 'On hold', kinds: ['ON_HOLD', 'HELD_UNTIL', 'PUT_ASIDE'] },
  { id: 'tax', label: 'Tax code', kinds: ['TAX_CODE'] }, { id: 'address', label: 'Address', kinds: ['ADDRESS'] }, { id: 'label', label: 'Label', kinds: ['LABEL_PROBLEM', 'CUSTOMS'] },
  { id: 'went', label: 'Cancelled here, shipped on the channel', kinds: ['CANCELLED_BUT_SHIPPED'] },
]
/** These stand as ONE thing to do, after the rest: a shop can have many old ones on its first day, and none of them is a parcel for today. */
export const WENT_CHIP = 'went'
export const chipOf = (kind: NeedKind): string => NEED_CHIPS.find((chip) => chip.kinds.includes(kind))!.id

/** What a button does. The page carries it out; the words come from here. */
export type VerbId =
  | 'label' | 'enter_tracking' | 'mcf' | 'ship_part' | 'hold' | 'release' | 'wake' | 'reply' | 'copy_reply' | 'write' | 'ask_address' | 'change_size' | 'keep_size' | 'confirm_cancel' | 'cancel' | 'cancel_amazon' | 'look_channel' | 'answer_cancel' | 'look_change'
  | 'buyer_safe' | 'ship_anyway' | 'block_buyer' | 'clear_mark' | 'tax' | 'address' | 'link_product' | 'open_product' | 'check_void' | 'open_parcels' | 'open_messages'
/** The right a button needs (permissions.ts). The API refuses again; this is for the grey button and its reason. */
export const VERB_RIGHT: Partial<Record<VerbId, string>> = {
  label: 'outbound.manage', enter_tracking: 'outbound.manage', mcf: 'outbound.manage', cancel_amazon: 'outbound.manage', ship_part: 'outbound.manage', hold: 'outbound.manage', release: 'outbound.manage', wake: 'outbound.manage', reply: 'messages.send', write: 'messages.send', ask_address: 'messages.send', change_size: 'orders.edit', look_change: 'orders.edit', keep_size: 'messages.send',
  confirm_cancel: 'orders.cancel', cancel: 'orders.cancel', answer_cancel: 'orders.cancel', buyer_safe: 'customers.edit', ship_anyway: 'outbound.manage', block_buyer: 'customers.edit', clear_mark: 'customers.edit', tax: 'customers.edit', address: 'orders.edit', check_void: 'outbound.manage',
}
export interface Verb {
  id: VerbId
  label: string
  /** Which piece it is about: a size, a product, a SKU. */
  about?: string
  /** Why the button is grey for this person or at this moment; absent = it can be pressed. */
  held?: string
}

export interface Need {
  kind: NeedKind
  chip: string
  turn: 'YOU' | 'OTHERS'
  tone: Tone
  /** "Due today, but size 43 is not here". */
  title: string
  /** One line below it: what stands behind it. */
  short: string
  /** The first is the main button. */
  verbs: Verb[]
  /** The moment after which it is too late; null = none is known. */
  by: string | null
}

export interface ShortFact { name: string; size: string | null; sku: string; productId: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED'; amazon: number | null; coming: { pieces: number; day: string | null; lateDays: number; number: string | null } | null }
export interface NeedFacts {
  channel: string
  /** "Amazon", as people read it. */
  channelName: string
  /** Short: "Marco F.", "moto_gino"; "The buyer" when nobody says it. */
  buyer: string
  ships: 'US' | 'AMAZON'
  status: string
  /** NOT_PAID: the channel says that the money has not come (api services/orders/unpaid.ts); ON_DELIVERY: it is paid at the door. */
  payment?: 'NOT_PAID' | 'ON_DELIVERY' | null
  shipBy: Date | null
  /** Every parcel has left, or the order is over: nothing waits. */
  left: boolean
  closed: boolean
  cancel: { state: 'ASKED' | 'NOT_SURE'; since: Date | null } | null
  /** Cancelled in Nexus, but the channel says that it shipped (cancelled-but-shipped.ts). */
  cancelledButShipped?: boolean
  /** The order is cancelled, and Amazon still sends it for us (Multi-Channel): the id of that order at Amazon in Nexus. */
  amazonStillShips?: string | null
  /** Another size was asked for at the shop, and nobody knows yet if the order says it now. */
  change: { state: 'ASKED' | 'NOT_SURE' } | null
  /** The parcel waits (order-wait.ts). */
  wait: { kind: 'SIZE_CHECK' | 'ADDRESS_CHECK' | 'HOLD'; until: Date; reason: string; since: Date | null } | null
  /** The order stands still because a person blocked the buyer: "This buyer is blocked by M. Prova, on 24 Dec 2026". */
  block: { words: string } | null
  /** The buyer carries a mark "Rejected" from before a block had a name: it stops nothing. */
  oldMark: boolean
  putAsideUntil: Date | null
  /** A parcel stands on hold: a person said so, it waits for stock, or a paid label is not written down. */
  hold: { reason: string | null; kind: 'PERSON' | 'STOCK' | 'LABEL' } | null
  /** A person holds this late order until somebody presses Release: it has no parcel yet, and the hold has no end (api order-wait.ts UNTIL_RELEASED). */
  openHold?: { reason: string; since: Date | null } | null
  /** Why nobody can put it on hold now (api services/fulfillment/order-wait.ts `noTimeToHold`); null = it can be. */
  holdHeld?: string | null
  voidOpen: boolean
  hasLabel: boolean
  /** The parcel goes with a carrier we pay ourselves, so there is no label to buy: its number is missing, or it is typed and the parcel can leave (`parcelStep`). */
  byHand?: 'TRACKING' | 'SHIP' | null
  /** The buyer changed the address at the shop after the label was printed (api services/orders/address-moved.ts). */
  addressMoved?: boolean
  stock: { short: ShortFact[]; /** Something of it can leave now. */ part: boolean; /** Amazon has all of it and may send it for us. */ mcf: boolean } | null
  sizes: { ordered: string[]; /** Two sizes of one product. */ two: boolean }
  chat: { failed: boolean; toAnswer: boolean; topic: string | null; wants: { size: string | null; here: number | null } | null; clock: { by: Date; tone: Tone; words: string } | null; /** Nexus can answer here (Etsy: only copy). */ copyOnly: boolean } | null
  /** "The buyer wants size 43, not 42", for a person who may not read the chats: never a word of the buyer, only that the parcel must wait. */
  wish?: string | null
  buyerCancels: boolean
  /** Why the buyer wants to cancel, as the channel says it ("Found cheaper somewhere else"); null = it says nothing. */
  cancelReason?: string | null
  risk: { why: string[] } | null
  taxMissing: boolean
  address: { gap: 'NUMBER' | 'STREET' | 'COUNTRY'; place: string } | null
  customs: { sku: string; country: string; productId: string | null } | null
}

const DAY_NAME: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }
/** "today 17:00", "tomorrow 10:00", "Fri 8 Jan 12:00", on the clock of the business. */
export function momentWords(at: Date, now: Date, timeZone = 'Europe/Rome'): string {
  const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at)
  const day = key(at)
  const name = day === key(now) ? 'today' : day === key(new Date(now.getTime() + LAST_DAY_MS)) ? 'tomorrow' : new Intl.DateTimeFormat('en-GB', { timeZone, ...DAY_NAME }).format(at).replace(',', '')
  return `${name} ${time}`
}
/** What a hold of an Amazon order costs that is late already. */
export const LATE_AT_AMAZON = 'Hurts the late shipment rate at Amazon'
const sameDay = (a: Date, b: Date, timeZone: string) => { const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); return f.format(a) === f.format(b) }
const pieces = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`
const bare = (words: string) => words.trim().replace(/[.!?]+$/, '')
const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)

const TOPIC_TITLES: Record<string, string> = {
  DELIVERY: 'asks when it leaves', CANCEL: 'wants to cancel', RETURN: 'wants to send it back', SIZE: 'asks about the size', ADDRESS: 'writes about the address', INVOICE: 'asks for an invoice', PROBLEM: 'has a problem', QUESTION: 'has a question', THANKS: 'wrote',
}

/** The button of an order that nothing stops: the same step as in its window. */
export const shipVerb = (byHand: NeedFacts['byHand']): Verb => (byHand === 'TRACKING' ? { id: 'enter_tracking', label: 'Enter tracking' } : byHand === 'SHIP' ? { id: 'open_parcels', label: 'Open the parcel' } : { id: 'label', label: 'Print label' })

/** Every reason this order waits, the most important first. Empty = nothing stops it. */
export function needsOf(f: NeedFacts, now: Date, timeZone = 'Europe/Rome'): Need[] {
  if (f.closed && !f.cancelledButShipped && !f.amazonStillShips) return []
  const out: Need[] = []
  const add = (kind: NeedKind, need: Omit<Need, 'kind' | 'chip' | 'turn' | 'by'> & { turn?: Need['turn']; by?: Date | null }) =>
    out.push({ kind, chip: chipOf(kind), turn: need.turn ?? 'YOU', tone: need.tone, title: need.title, short: need.short, verbs: need.verbs, by: (need.by === undefined ? f.shipBy : need.by)?.toISOString() ?? null })
  // Amazon packs a cancelled order in this moment. Nexus never stops Amazon by itself: one button, pressed by a person.
  if (f.closed && f.amazonStillShips) {
    add('AMAZON_STILL_SHIPS', { tone: 'danger', by: null, title: 'Cancelled, and Amazon still sends it', short: 'You let Amazon ship this order. Cancel it there before the parcel leaves', verbs: [{ id: 'cancel_amazon', label: 'Cancel it at Amazon', about: f.amazonStillShips }] })
    return out
  }
  // It is over in Nexus and not in the world: this alone is said, whatever else the order lacks.
  if (f.cancelledButShipped) {
    add('CANCELLED_BUT_SHIPPED', { tone: 'warning', by: null, title: `Cancelled in Nexus, but ${f.channelName} says it shipped`, short: `Look at the order on ${f.channelName}, then say what you saw`, verbs: [{ id: 'answer_cancel', label: 'Say what you saw' }, { id: 'look_channel', label: `Open on ${f.channelName}` }] })
    return out
  }
  const write: Verb = f.chat?.copyOnly || f.channel === 'ETSY' ? { id: 'open_messages', label: 'Write' } : { id: 'write', label: 'Write' }
  const label: Verb[] = f.stock?.short.length || f.hasLabel || f.wait || f.openHold || f.hold || f.block || f.cancel || f.change || f.payment === 'NOT_PAID' ? [] : [shipVerb(f.byHand)]
  // Who waits for goods puts the order on hold, also when it is late; what stands already gets its way back in the same place.
  const wait: Verb[] = f.hold?.kind === 'PERSON' || f.wait?.kind === 'HOLD' || f.openHold ? [{ id: 'release', label: 'Release' }] : f.hold || f.wait || f.block || f.cancel || f.change || f.holdHeld === undefined ? [] : [{ id: 'hold', label: 'Hold', ...(f.holdHeld ? { held: f.holdHeld } : {}) }]
  const lastDay = (until: Date) => until.getTime() - now.getTime() <= LAST_DAY_MS
  const ago = (since: Date | null) => (since ? `Asked ${durationWords(now.getTime() - since.getTime())} ago. ` : '')

  if (!f.left && f.ships === 'US') {
    if (f.cancel?.state === 'NOT_SURE') {
      add('CANCEL_NOT_SURE', { tone: 'danger', title: `Not sure if ${f.channelName} cancelled it`, short: `Do not ship it. Look at the order on ${f.channelName} first`, verbs: [{ id: 'answer_cancel', label: 'Say what you saw' }, { id: 'look_channel', label: `Open on ${f.channelName}` }] })
    }
    if (f.change?.state === 'NOT_SURE') {
      add('CHANGE_NOT_SURE', { tone: 'danger', title: `Not sure if ${f.channelName} changed the size`, short: 'No label until it is clear. Both sizes are kept for this order', verbs: [{ id: 'look_change', label: 'Look again' }, { id: 'look_channel', label: `Open on ${f.channelName}` }] })
    }
    if (f.buyerCancels && !f.cancel) {
      add('BUYER_CANCELS', { tone: 'warning', title: `${f.buyer} pressed Cancel on ${f.channelName}`, short: `${f.cancelReason ? `“${bare(f.cancelReason)}”. ` : ''}Not shipped. Does not count against us`, verbs: [{ id: 'confirm_cancel', label: 'Confirm cancel' }, write] })
    }
    if (f.block) {
      // Red until a person decides: it has no end, so the order can become late here.
      add('BLOCKED_BUYER', { tone: 'danger', title: bare(f.block.words), short: `No label until you decide${f.shipBy ? `. Ship by ${momentWords(f.shipBy, now, timeZone)}` : ''}`, verbs: [{ id: 'cancel', label: 'Cancel order' }, { id: 'ship_anyway', label: 'Ship anyway' }] })
    }
    const wants = f.chat?.toAnswer && !f.change ? f.chat.wants : null
    if (wants) {
      const ordered = f.sizes.ordered.length === 1 ? f.sizes.ordered[0] : null
      add('WANTS_SIZE', {
        tone: 'warning', by: earliest(f.shipBy, f.chat!.clock?.by ?? null), title: wants.size ? `${f.buyer} wants size ${wants.size}${ordered ? `, not ${ordered}` : ''}` : `${f.buyer} wants another size`,
        short: wants.size && wants.here !== null ? (wants.here > 0 ? `${wants.here} of ${wants.size} here. The right reply is ready` : `No ${wants.size} here`) : 'Nobody said which one yet',
        verbs: [...(wants.size ? [{ id: 'change_size' as const, label: 'Change size', about: wants.size }] : []), f.chat!.copyOnly ? { id: 'copy_reply', label: 'Copy the reply' } : { id: 'reply', label: 'Reply' }, ...(ordered ? [{ id: 'keep_size' as const, label: `Keep ${ordered}`, about: ordered }] : [])],
      })
    }
    // Without it their row said "Print label", and one press made a parcel of the wrong size.
    if (!wants && f.wish && !f.change) add('WANTS_SIZE', { tone: 'warning', title: f.wish, short: 'Do not ship it yet: a person who answers the buyers decides first', verbs: [] })
    if (!f.block && f.oldMark) {
      add('OLD_MARK', { tone: 'warning', title: 'This buyer was marked Rejected in the past', short: 'Nobody noted by whom. The parcel can ship meanwhile', verbs: [{ id: 'block_buyer', label: 'Block this buyer' }, { id: 'clear_mark', label: 'Take the mark away' }] })
    } else if (!f.block && f.risk) {
      add('RISKY_BUYER', { tone: 'warning', title: 'Check this buyer before you ship', short: f.risk.why.length ? upper(f.risk.why.join(', ')) : 'Nexus finds this order unusual', verbs: [{ id: 'buyer_safe', label: 'Release' }, { id: 'cancel', label: 'Cancel order' }] })
    }
    // Before what is short and before a message: it is late, it has no end, and only this row brings it back to mind. While a cancel is open
    // at the channel there is nothing to release.
    if (f.openHold && !f.cancel) {
      const age = f.openHold.since ? now.getTime() - f.openHold.since.getTime() : 0
      add('ON_HOLD', {
        tone: 'warning', title: `On hold: ${bare(f.openHold.reason)}`, verbs: [{ id: 'release', label: 'Release' }, write],
        short: [age >= LAST_DAY_MS && `Held for ${durationWords(age)}`, f.channel === 'AMAZON' && f.shipBy && f.shipBy < now && LATE_AT_AMAZON, 'No end: release it, or it stays here'].filter(Boolean).join('. '),
      })
    }
    const unlinked = f.stock?.short.find((s) => s.reason === 'UNLINKED')
    const short = f.stock?.short.find((s) => s.reason === 'SHORT')
    if (short) {
      const what = short.size ? `size ${short.size}` : short.name
      const late = !!f.shipBy && f.shipBy < now
      const today = !!f.shipBy && !late && sameDay(f.shipBy, now, timeZone)
      const gone = short.have > 0 ? `only ${short.have} of ${short.need} ${short.size ? `in ${what}` : `of ${what}`} ${short.have === 1 ? 'is' : 'are'} here` : `${what} is not here`
      const coming = !short.coming ? 'None is on the way' : short.coming.lateDays > 0 ? `${short.coming.number ?? 'The delivery'} is ${short.coming.lateDays} ${short.coming.lateDays === 1 ? 'day' : 'days'} late` : `${pieces(short.coming.pieces)} ${short.coming.pieces === 1 ? 'comes' : 'come'}${short.coming.day ? ` ${dayWords(short.coming.day, timeZone)}` : ', no date yet'}`
      add('NO_STOCK', {
        tone: late || today ? 'danger' : 'warning', title: late ? `${durationWords(now.getTime() - f.shipBy!.getTime())} late: ${gone}` : today ? `Due today, but ${gone}` : upper(gone),
        short: `Here ${short.have}${short.amazon !== null ? `, at Amazon ${short.amazon}` : ''}. ${coming}`,
        verbs: [...(f.stock!.mcf ? [{ id: 'mcf' as const, label: 'Let Amazon ship' }] : f.stock!.part ? [{ id: 'ship_part' as const, label: 'Ship what we have' }] : []), write, ...wait],
      })
    } else if (unlinked) {
      add('NO_PRODUCT', { tone: 'warning', title: `Nexus does not know ${unlinked.sku}`, short: 'No product is linked to it, so nobody knows its stock', verbs: [{ id: 'link_product', label: 'Link the product', about: unlinked.sku }] })
    }
    if (f.voidOpen) add('LABEL_PROBLEM', { tone: 'danger', title: 'Not sure the old label was cancelled', short: 'Check it at the carrier before you print a new one', verbs: [{ id: 'check_void', label: 'Check the label' }] })
    else if (f.addressMoved) add('LABEL_PROBLEM', { tone: 'danger', title: 'The buyer has a new address, the label has the old one', short: 'Do not send it: void the label, then buy a new one', verbs: [{ id: 'open_parcels', label: 'Open the parcel' }] })
    else if (f.hold?.kind === 'LABEL') add('LABEL_PROBLEM', { tone: 'danger', title: 'A paid label is not written down', short: bare(f.hold.reason ?? 'Settle it before you buy another one'), verbs: [{ id: 'open_parcels', label: 'Settle it' }] })
  }

  // A message is a reason of its own as long as the order is open; once the parcel is gone it stands in Messages only.
  if (!f.left && f.chat && f.ships === 'US') {
    if (f.chat.failed) add('NOT_SENT', { tone: 'danger', by: earliest(f.shipBy, f.chat.clock?.by ?? null), title: `Your answer to ${f.buyer} did not go out`, short: 'The channel refused it, or nobody knows', verbs: [{ id: 'reply', label: 'Look' }] })
    else if (f.chat.toAnswer && !f.chat.wants) {
      const ready = f.stock && !f.stock.short.length ? '. The goods are here' : ''
      add('BUYER_WROTE', {
        tone: f.chat.clock?.tone === 'danger' ? 'danger' : 'warning', by: earliest(f.shipBy, f.chat.clock?.by ?? null), title: `${f.buyer} ${TOPIC_TITLES[f.chat.topic ?? ''] ?? 'wrote'}`,
        short: `${f.chat.clock ? `${upper(f.chat.clock.words)}${/late|closed/i.test(f.chat.clock.words) ? '' : ' to answer'}` : 'Waits for an answer'}${ready}`,
        verbs: [f.chat.copyOnly ? { id: 'copy_reply', label: 'Copy the reply' } : { id: 'reply', label: 'Reply' }, ...label],
      })
    }
  }

  if (!f.left && f.ships === 'US') {
    // It waited for stock, and the stock is here: the held parcel does not move by itself.
    if (f.hold?.kind === 'STOCK' && f.stock && !f.stock.short.length) add('ON_HOLD', { tone: 'warning', title: 'The goods are here now: this parcel can go', short: 'It waited for stock. Release it, then print the label', verbs: [{ id: 'release', label: 'Release' }] })
    if (f.status === 'ON_HOLD' && !f.hold) add('ON_HOLD', { tone: 'warning', title: `${f.channelName} holds this order`, short: 'It is not in the ship queue until the channel lets it go', verbs: [{ id: 'look_channel', label: `Open on ${f.channelName}` }] })
    if (f.hold?.kind === 'PERSON') add('ON_HOLD', { tone: 'warning', title: `On hold: ${bare(f.hold.reason ?? 'no reason written')}`, short: 'It has no end. Release it, or it stays here', verbs: [{ id: 'release', label: 'Release' }, write] })
    if (f.address) {
      add('ADDRESS', {
        tone: 'neutral', title: `The ${{ NUMBER: 'street number', STREET: 'street', COUNTRY: 'country' }[f.address.gap]} is missing`, short: `${f.address.place ? `${f.address.place}. ` : ''}The label can fail`,
        verbs: [{ id: 'ask_address', label: 'Ask the buyer' }, { id: 'address', label: f.address.gap === 'NUMBER' ? 'Add number' : 'Change address' }],
      })
    }
    if (f.customs) add('CUSTOMS', { tone: 'neutral', title: `${f.customs.sku} has no customs code`, short: `${f.customs.country} is outside the EU: no label without it`, verbs: [{ id: 'open_product', label: 'Add the code', ...(f.customs.productId ? { about: f.customs.productId } : {}) }] })
  }
  if (f.taxMissing && !f.left) add('TAX_CODE', { tone: 'neutral', title: 'Company order, no tax code', short: 'No invoice without it. The parcel can ship', verbs: [{ id: 'tax', label: 'Add tax code' }, ...label] })

  if (!f.left && f.ships === 'US') {
    if (f.wait) {
      const until = momentWords(f.wait.until, now, timeZone)
      const turn = lastDay(f.wait.until) ? 'YOU' as const : 'OTHERS' as const
      const answered = !!f.chat?.toAnswer || !!f.wish // then the buyer's own words stand above
      if (f.wait.kind === 'HOLD') add('HELD_UNTIL', { tone: 'neutral', turn, by: f.wait.until, title: `On hold: ${bare(f.wait.reason)}`, short: `Until ${until}. Then it can ship`, verbs: [{ id: 'release', label: 'Release' }, write] })
      else if (!answered) {
        const size = f.wait.kind === 'SIZE_CHECK'
        const two = size && f.sizes.two
        add(two ? 'TWO_SIZES' : size ? 'SIZE_ASKED' : 'ADDRESS_ASKED', {
          tone: 'neutral', turn: two ? 'YOU' : turn, by: f.wait.until, title: two ? `Two sizes, ${f.sizes.ordered.slice(0, 3).join(' and ')}: is that right?` : size ? 'No answer about the size yet' : 'No answer about the address yet',
          short: `${ago(f.wait.since)}Ships as ordered ${until}`, verbs: [{ id: 'release', label: 'Ship as ordered' }, write],
        })
      }
    }
    if (f.cancel?.state === 'ASKED') add('CANCEL_ASKED', { tone: 'neutral', turn: 'OTHERS', title: `${f.channelName} works on the cancel`, short: `${ago(f.cancel.since)}Do not ship it. Nexus reads the answer`, verbs: [] })
    if (f.putAsideUntil && !f.wait) add('PUT_ASIDE', { tone: 'neutral', turn: 'OTHERS', by: f.putAsideUntil, title: `Put aside until ${momentWords(f.putAsideUntil, now, timeZone)}`, short: 'It comes back into the ship queue by itself', verbs: [{ id: 'wake', label: 'Back to the queue' }] })
  }
  // What is ours to do stands before what others decide; within both, the order above.
  const all = [...out.filter((n) => n.turn === 'YOU'), ...out.filter((n) => n.turn === 'OTHERS')]
  // A late order can be held whatever it waits for, when its parcel can stand: after the buttons that solve it, never before them.
  const top = all[0]
  if (top?.turn === 'YOU' && top.verbs.length && !f.left && f.ships === 'US' && f.shipBy && f.shipBy < now && f.holdHeld === null && wait[0]?.id === 'hold' && !top.verbs.some((verb) => verb.id === 'hold')) top.verbs = [...top.verbs, ...wait]
  // Somebody holds it, and something else comes first in the row: the row still says it, and Release is as near as Hold was.
  if (top && top.kind !== 'ON_HOLD' && !f.left && !f.cancel && (f.openHold || f.hold?.kind === 'PERSON') && !top.verbs.some((verb) => verb.id === 'release')) {
    top.short = `On hold. ${top.short}`
    top.verbs = [...top.verbs, { id: 'release', label: 'Release' }]
  }
  return all
}

const earliest = (a: Date | null, b: Date | null): Date | null => (a && b ? (a < b ? a : b) : a ?? b)
/** "Fri 8 Jan" of a day key. */
export const dayWords = (day: string, timeZone = 'Europe/Rome'): string => new Intl.DateTimeFormat('en-GB', { timeZone, ...DAY_NAME }).format(new Date(`${day}T12:00:00Z`)).replace(',', '')

/** The order of a list of needs: what is over first, then what ends soonest; no time last. Same time: danger before the rest. */
export function byUrgency(a: Pick<Need, 'by' | 'tone'>, b: Pick<Need, 'by' | 'tone'>): number {
  const at = (n: Pick<Need, 'by'>) => (n.by ? Date.parse(n.by) : Number.POSITIVE_INFINITY)
  const [x, y] = [at(a), at(b)]
  if (x !== y) return x < y ? -1 : 1
  const rank = (n: Pick<Need, 'tone'>) => (n.tone === 'danger' ? 0 : n.tone === 'warning' ? 1 : 2)
  return rank(a) - rank(b)
}

// ── The state of an order, in one word ──────────────────────────────

export type OrderState =
  | 'NOT_PAID' | 'PENDING' | 'TO_SHIP' | 'NO_STOCK' | 'WAITS_SIZE' | 'WAITS_ADDRESS' | 'ON_HOLD' | 'CANCEL_ASKED' | 'LABEL_READY' | 'PART_LEFT' | 'SHIPPED' | 'DELIVERED' | 'RETURNED' | 'PAID_BACK' | 'CANCELLED'
export const ORDER_STATE_WORDS: Record<OrderState, { words: string; tone: Tone }> = {
  NOT_PAID: { words: 'Not paid yet', tone: 'neutral' }, PENDING: { words: 'Pending', tone: 'neutral' }, TO_SHIP: { words: 'To ship', tone: 'info' }, NO_STOCK: { words: 'Waiting for stock', tone: 'warning' }, WAITS_SIZE: { words: 'Waiting for size', tone: 'warning' },
  WAITS_ADDRESS: { words: 'Waiting for address', tone: 'warning' }, ON_HOLD: { words: 'On hold', tone: 'warning' }, CANCEL_ASKED: { words: 'Cancel asked', tone: 'warning' }, LABEL_READY: { words: 'Label printed', tone: 'info' }, PART_LEFT: { words: 'Part shipped', tone: 'info' },
  SHIPPED: { words: 'Shipped', tone: 'info' }, DELIVERED: { words: 'Delivered', tone: 'success' }, RETURNED: { words: 'Returned', tone: 'neutral' }, PAID_BACK: { words: 'Paid back', tone: 'neutral' }, CANCELLED: { words: 'Cancelled', tone: 'neutral' },
}
export function orderStateOf(f: Pick<NeedFacts, 'status' | 'payment' | 'ships' | 'left' | 'cancel' | 'change' | 'block' | 'openHold' | 'wait' | 'putAsideUntil' | 'hold' | 'hasLabel' | 'stock'>): OrderState {
  switch (f.status) {
    case 'CANCELLED': return 'CANCELLED'
    case 'REFUNDED': return 'PAID_BACK'
    case 'RETURNED': return 'RETURNED'
    case 'DELIVERED': return 'DELIVERED'
    case 'SHIPPED': return 'SHIPPED'
    case 'AWAITING_PAYMENT': return 'NOT_PAID'
  }
  if (f.left) return 'SHIPPED'
  if (f.status === 'PARTIALLY_SHIPPED' && !f.hold) return 'PART_LEFT'
  // Amazon ships it: what happens in its warehouse nobody tells us.
  if (f.ships === 'AMAZON') return f.payment === 'NOT_PAID' ? 'NOT_PAID' : 'PENDING'
  if (f.cancel) return 'CANCEL_ASKED'
  if (f.block || f.change || f.openHold) return 'ON_HOLD'
  if (f.wait) return f.wait.kind === 'SIZE_CHECK' ? 'WAITS_SIZE' : f.wait.kind === 'ADDRESS_CHECK' ? 'WAITS_ADDRESS' : 'ON_HOLD'
  if (f.hold) return f.hold.kind === 'STOCK' ? 'NO_STOCK' : 'ON_HOLD'
  if (f.putAsideUntil || f.status === 'ON_HOLD') return 'ON_HOLD'
  if (f.hasLabel) return 'LABEL_READY'
  if (f.payment === 'NOT_PAID') return 'NOT_PAID'
  return f.stock?.short.length ? 'NO_STOCK' : 'TO_SHIP'
}
