import { describe, expect, it } from 'vitest'
import { byUrgency, chipOf, momentWords, shipVerb, NEED_CHIPS, needsOf, orderStateOf, ORDER_STATE_WORDS, VERB_RIGHT, WENT_CHIP, type NeedFacts, type NeedKind } from './order-needs.js'
import { FEATURES } from './permissions.js'

const NOW = new Date('2026-12-24T09:00:00.000Z') // 10:00 in Rome
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000)
const base: NeedFacts = {
  channel: 'SHOPIFY', channelName: 'Shopify', buyer: 'Marco F.', ships: 'US', status: 'PROCESSING', shipBy: at(50), left: false, closed: false, cancel: null, change: null, wait: null, block: null, oldMark: false, putAsideUntil: null, hold: null, voidOpen: false, hasLabel: false,
  stock: { short: [], part: false, mcf: false }, sizes: { ordered: ['L'], two: false }, chat: null, buyerCancels: false, risk: null, taxMissing: false, address: null, customs: null,
}
const f = (over: Partial<NeedFacts> = {}): NeedFacts => ({ ...base, ...over })
const line = (over = {}) => ({ name: 'Giacca', size: '43', sku: 'TEST-43', productId: 'p', need: 1, have: 0, reason: 'SHORT' as const, amazon: null, coming: null, ...over })
const chat = (over = {}) => ({ failed: false, toAnswer: true, topic: null, wants: null, clock: null, copyOnly: false, ...over })
const first = (over: Partial<NeedFacts>) => needsOf(f(over), NOW)[0]
const kinds = (over: Partial<NeedFacts>) => needsOf(f(over), NOW).map((n) => n.kind)

describe('why an order waits', () => {
  it('nothing stops it: no reason', () => { expect(needsOf(f(), NOW)).toEqual([]) })

  it('no stock: today and late are red, with the size, what Amazon has and what is on the way', () => {
    const short = [line({ amazon: 6, coming: { pieces: 60, day: '2027-01-08', lateDays: 0, number: 'PO-7' } })]
    expect(first({ shipBy: at(7), stock: { short, part: false, mcf: true } })).toMatchObject({ kind: 'NO_STOCK', chip: 'stock', tone: 'danger', title: 'Due today, but size 43 is not here', short: 'Here 0, at Amazon 6. 60 pieces come Fri 8 Jan', verbs: [{ id: 'mcf', label: 'Let Amazon ship' }, { id: 'write', label: 'Write' }] })
    expect(first({ shipBy: at(-30), stock: { short: [line({ size: 'M', coming: { pieces: 5, day: '2026-12-22', lateDays: 2, number: 'PO-9' } })], part: false, mcf: false } })).toMatchObject({ title: '30 h late: size M is not here', short: 'Here 0. PO-9 is 2 days late' })
    expect(first({ stock: { short: [line({ need: 3, have: 1 })], part: true, mcf: false } })).toMatchObject({ tone: 'warning', title: 'Only 1 of 3 in size 43 is here', short: 'Here 1. None is on the way', verbs: [{ id: 'ship_part', label: 'Ship what we have' }, { id: 'write', label: 'Write' }] })
    expect(first({ stock: { short: [line({ size: null, name: 'Gilet Air' })], part: false, mcf: false } }).title).toBe('Gilet Air is not here')
    expect(first({ stock: { short: [line({ reason: 'UNLINKED', sku: 'UNKNOWN-1' })], part: false, mcf: false } })).toMatchObject({ kind: 'NO_PRODUCT', verbs: [{ id: 'link_product', about: 'UNKNOWN-1' }] })
  })
  it('🔴 who waits for goods can hold the order, also a late one: the main button stays the first, and Release takes its place after', () => {
    const verbs = (over: Partial<NeedFacts>, part = false) => first({ stock: { short: [line()], part, mcf: false }, holdHeld: null, ...over }).verbs
    const ids = (over: Partial<NeedFacts>, part = false) => verbs(over, part).map((verb) => verb.id)
    expect(ids({ shipBy: at(-30) }, true)).toEqual(['ship_part', 'write', 'hold'])
    expect([ids({ shipBy: at(-30) }), ids({}), ids({ shipBy: null })]).toEqual([['write', 'hold'], ['write', 'hold'], ['write', 'hold']])
    expect(verbs({ shipBy: at(-30), holdHeld: 'No parcel yet.' })[1]).toEqual({ id: 'hold', label: 'Hold', held: 'No parcel yet.' })
    expect(VERB_RIGHT.hold).toBe('outbound.manage')
    // On hold already: the way back. What waits for stock, or stands still for another reason, gets neither.
    expect(ids({ hold: { reason: 'Wait for stock', kind: 'PERSON' } })).toEqual(['write', 'release'])
    expect(ids({ wait: { kind: 'HOLD', until: at(40), reason: 'x', since: null } })).toEqual(['write', 'release'])
    for (const over of [{ hold: { reason: null, kind: 'STOCK' } }, { wait: { kind: 'SIZE_CHECK', until: at(40), reason: 'x', since: null } }] as Array<Partial<NeedFacts>>) expect(ids(over)).toEqual(['write'])
    const short = (over: Partial<NeedFacts>) => needsOf(f({ stock: { short: [line()], part: false, mcf: false }, holdHeld: null, ...over }), NOW).find((need) => need.kind === 'NO_STOCK')!.verbs.map((verb) => verb.id)
    expect(short({ block: { words: 'Blocked' } })).toEqual(['write'])
  })
  it('🔴 a late order can be held whatever it waits for, after its own buttons; not when nothing can be held, and an order in time as before', () => {
    const ids = (over: Partial<NeedFacts>) => first({ shipBy: at(-30), holdHeld: null, chat: chat({ topic: 'DELIVERY' }), ...over }).verbs.map((verb) => verb.id)
    expect(ids({})).toEqual(['reply', 'label', 'hold'])
    for (const over of [{ holdHeld: 'No parcel yet.' }, { holdHeld: undefined }, { shipBy: at(50) }, { shipBy: null }, { hold: { reason: 'x', kind: 'PERSON' } }] as Array<Partial<NeedFacts>>) expect(ids(over)).not.toContain('hold')
    expect(first({ shipBy: at(-30), holdHeld: null, cancel: { state: 'NOT_SURE', since: null } }).verbs.map((verb) => verb.id)).not.toContain('hold')
    // Nobody but the person who answers the buyers decides here: no button is added where none stood.
    expect(first({ shipBy: at(-30), holdHeld: null, wish: 'The buyer wants size 43, not 42' }).verbs).toEqual([])
  })
  it('🔴 a parcel with a carrier we pay ourselves has no label to buy: the button of the row says what the window of the order says', () => {
    expect([shipVerb(undefined), shipVerb(null)].map((verb) => verb.label)).toEqual(['Print label', 'Print label'])
    expect(shipVerb('TRACKING')).toEqual({ id: 'enter_tracking', label: 'Enter tracking' })
    expect(shipVerb('SHIP')).toEqual({ id: 'open_parcels', label: 'Open the parcel' })
    expect(VERB_RIGHT.enter_tracking).toBe('outbound.manage')
    const verbs = (over: Partial<NeedFacts>) => first({ chat: chat({ topic: 'DELIVERY' }), ...over }).verbs.map((verb) => verb.id)
    expect(verbs({})).toContain('label')
    expect(verbs({ byHand: 'TRACKING' })).toContain('enter_tracking')
    expect(verbs({ byHand: 'TRACKING' })).not.toContain('label')
  })
  it('🔴 stock nobody could read is no reason and no "ready"', () => { expect(kinds({ stock: null })).toEqual([]) })

  it('a cancel nobody is sure about stands before everything', () => {
    expect(kinds({ cancel: { state: 'NOT_SURE', since: null }, stock: { short: [line()], part: false, mcf: false }, chat: chat() })[0]).toBe('CANCEL_NOT_SURE')
    expect(first({ cancel: { state: 'NOT_SURE', since: null } })).toMatchObject({ tone: 'danger', verbs: [{ id: 'answer_cancel' }, { id: 'look_channel', label: 'Open on Shopify' }] })
    expect(first({ cancel: { state: 'ASKED', since: at(-1) } })).toMatchObject({ kind: 'CANCEL_ASKED', turn: 'OTHERS', short: 'Asked 60 min ago. Do not ship it. Nexus reads the answer'.replace('60 min', '1 h'), verbs: [] })
  })
  it('🔴 cancelled in Nexus but shipped for the channel: one reason with a chip of its own, also when the order is closed, and nothing beside it', () => {
    const over = { status: 'CANCELLED', closed: true, cancelledButShipped: true, taxMissing: true, stock: { short: [line()], part: false, mcf: false } }
    expect(needsOf(f(over), NOW)).toMatchObject([{ kind: 'CANCELLED_BUT_SHIPPED', chip: WENT_CHIP, turn: 'YOU', tone: 'warning', by: null, title: 'Cancelled in Nexus, but Shopify says it shipped', verbs: [{ id: 'answer_cancel' }, { id: 'look_channel' }] }])
    expect(kinds({ ...over, status: 'DELIVERED', left: true, closed: false }), 'eBay calls it finished').toEqual(['CANCELLED_BUT_SHIPPED'])
    expect(kinds({ ...over, cancelledButShipped: false })).toEqual([])
  })
  it('🔴 nobody knows which size Shopify has: no label button, "Look again", and no second "Change size"', () => {
    const wants = chat({ wants: { size: 'M', here: 3 } })
    expect(first({ change: { state: 'NOT_SURE' }, chat: wants })).toMatchObject({ kind: 'CHANGE_NOT_SURE', chip: 'size', tone: 'danger', verbs: [{ id: 'look_change', label: 'Look again' }, { id: 'look_channel' }] })
    expect(kinds({ change: { state: 'NOT_SURE' }, chat: wants })).not.toContain('WANTS_SIZE')
    expect(orderStateOf(f({ change: { state: 'ASKED' } }))).toBe('ON_HOLD')
  })
  it('the buyer pressed Cancel; while our own cancel is open that is no second reason', () => {
    expect(first({ buyerCancels: true })).toMatchObject({ kind: 'BUYER_CANCELS', title: 'Marco F. pressed Cancel on Shopify', verbs: [{ id: 'confirm_cancel', label: 'Confirm cancel' }, { id: 'write' }] })
    expect(kinds({ buyerCancels: true, cancel: { state: 'ASKED', since: null } })).toEqual(['CANCEL_ASKED'])
  })
  it('🔴 the buyer pressed Cancel and the channel says why: the reason stands in the row', () => {
    expect(first({ buyerCancels: true }).short).toBe('Not shipped. Does not count against us')
    expect(first({ buyerCancels: true, cancelReason: 'Found cheaper somewhere else.' }).short).toBe('“Found cheaper somewhere else”. Not shipped. Does not count against us')
  })
  it('🔴 a late order somebody holds until Release: in "On hold", for you, before the stock and the message; after a day it says how old it is, at Amazon what it costs', () => {
    const held = (since: Date | null, over: Partial<NeedFacts> = {}) => first({ shipBy: at(-50), openHold: { reason: 'Wait for stock', since }, holdHeld: null, ...over })
    expect(held(at(-3))).toMatchObject({ kind: 'ON_HOLD', chip: 'hold', turn: 'YOU', tone: 'warning', title: 'On hold: Wait for stock', short: 'No end: release it, or it stays here', by: at(-50).toISOString(), verbs: [{ id: 'release', label: 'Release' }, { id: 'write' }] })
    expect(held(at(-30)).short).toBe('Held for 30 h. No end: release it, or it stays here')
    expect(held(at(-24 * 5)).short).toBe('Held for 5 days. No end: release it, or it stays here')
    expect(held(at(-24 * 5), { channel: 'AMAZON', channelName: 'Amazon' }).short).toBe('Held for 5 days. Hurts the late shipment rate at Amazon. No end: release it, or it stays here')
    expect(held(null, { channel: 'AMAZON', shipBy: at(20) }).short, 'Amazon moved its time').toBe('No end: release it, or it stays here')
    const both = { shipBy: at(-50), openHold: { reason: 'x', since: null }, stock: { short: [line()], part: false, mcf: false }, chat: chat() }
    expect(kinds(both)).toEqual(['ON_HOLD', 'NO_STOCK', 'BUYER_WROTE'])
    expect(kinds({ ...both, buyerCancels: true })[0], 'what the buyer wants comes first').toBe('BUYER_CANCELS')
    expect(needsOf(f(both), NOW).flatMap((need) => need.verbs.map((verb) => verb.id)), 'no label, and no second hold').not.toEqual(expect.arrayContaining(['label']))
    expect(kinds({ openHold: both.openHold, cancel: { state: 'ASKED', since: null } }), 'the channel answers first').toEqual(['CANCEL_ASKED'])
    expect(kinds({ ...both, left: true })).toEqual([])
    expect(orderStateOf(f({ openHold: { reason: 'x', since: null } }))).toBe('ON_HOLD')
  })
  it('🔴 a held order whose buyer wants something first: the row still says that it is on hold, and Release is there', () => {
    const wants = chat({ wants: { size: 'M', here: 0 } })
    for (const held of [{ openHold: { reason: 'x', since: null } }, { hold: { kind: 'PERSON' as const, reason: 'x' } }] as Array<Partial<NeedFacts>>) {
      const top = first({ shipBy: at(-50), chat: wants, ...held })
      expect(top).toMatchObject({ kind: 'WANTS_SIZE', short: expect.stringMatching(/^On hold\. /) })
      expect(top.verbs.map((verb) => verb.id)).toEqual(['change_size', 'reply', 'keep_size', 'release'])
    }
    expect(first({ shipBy: at(-50), chat: wants }).short).not.toContain('On hold')
  })
  it('wants another size: which one, how many are here, and "Keep L"', () => {
    expect(first({ chat: chat({ wants: { size: 'M', here: 3 }, clock: { by: at(5), tone: 'warning', words: '5 h left' } }) })).toMatchObject({ kind: 'WANTS_SIZE', title: 'Marco F. wants size M, not L', short: '3 of M here. The right reply is ready', by: at(5).toISOString(), verbs: [{ id: 'change_size', about: 'M' }, { id: 'reply' }, { id: 'keep_size', label: 'Keep L', about: 'L' }] })
    expect(first({ chat: chat({ wants: { size: 'M', here: 0 } }) }).short).toBe('No M here')
    expect(first({ chat: chat({ wants: { size: null, here: null } }) })).toMatchObject({ kind: 'WANTS_SIZE', verbs: [{ id: 'reply' }, { id: 'keep_size' }] })
    // A person who may not read the chats: the order waits all the same, without a word of the chat and without a button.
    expect(first({ wish: 'The buyer wants size M, not L' })).toMatchObject({ kind: 'WANTS_SIZE', tone: 'warning', turn: 'YOU', title: 'The buyer wants size M, not L', verbs: [] })
    expect(kinds({ wish: 'The buyer wants size M, not L', wait: { kind: 'SIZE_CHECK', until: at(40), reason: 'We asked', since: at(-22) } }), 'said once').toEqual(['WANTS_SIZE'])
    expect(kinds({ wish: 'The buyer wants size M, not L', change: { state: 'NOT_SURE' } })).not.toContain('WANTS_SIZE')
  })

  it('🔴 a blocked buyer is red until a person decides, with who and when, "Cancel order" and "Ship anyway"', () => {
    expect(first({ block: { words: 'This buyer is blocked by Prova Titolare, on 24 Dec 2026' } })).toMatchObject({ kind: 'BLOCKED_BUYER', chip: 'risk', tone: 'danger', title: 'This buyer is blocked by Prova Titolare, on 24 Dec 2026', verbs: [{ id: 'cancel' }, { id: 'ship_anyway', label: 'Ship anyway' }] })
    expect(orderStateOf(f({ block: { words: 'x' } }))).toBe('ON_HOLD')
  })
  it('🔴 an old mark without a name is amber, and the parcel can ship meanwhile', () => {
    expect(first({ oldMark: true })).toMatchObject({ kind: 'OLD_MARK', chip: 'risk', tone: 'warning', title: 'This buyer was marked Rejected in the past', short: 'Nobody noted by whom. The parcel can ship meanwhile', verbs: [{ id: 'block_buyer', label: 'Block this buyer' }, { id: 'clear_mark', label: 'Take the mark away' }] })
    expect(orderStateOf(f({ oldMark: true }))).toBe('TO_SHIP')
  })
  it('a risky buyer names the reasons', () => {
    expect(first({ risk: { why: ['first order', 'costs €389.90'] } })).toMatchObject({ kind: 'RISKY_BUYER', short: 'First order, costs €389.90', verbs: [{ id: 'buyer_safe', label: 'Release' }, { id: 'cancel' }] })
  })

  it('the buyer wrote: what about, how long is left, and "Print label" when the goods are here', () => {
    expect(first({ chat: chat({ topic: 'DELIVERY', clock: { by: at(5), tone: 'warning', words: '5 h left' } }) })).toMatchObject({ kind: 'BUYER_WROTE', title: 'Marco F. asks when it leaves', short: '5 h left to answer. The goods are here', verbs: [{ id: 'reply' }, { id: 'label' }] })
    expect(first({ stock: null, chat: chat({ clock: { by: at(-2), tone: 'danger', words: 'Late by 2 h' } }) })).toMatchObject({ tone: 'danger', short: 'Late by 2 h' })
    expect(first({ chat: chat({ copyOnly: true }) }).verbs[0]).toMatchObject({ id: 'copy_reply', label: 'Copy the reply' })
    expect(first({ chat: chat({ failed: true, toAnswer: false }) })).toMatchObject({ kind: 'NOT_SENT', tone: 'danger' })
    expect(kinds({ chat: chat(), left: true }), 'once the parcel is gone it stands in Messages only').toEqual([])
  })

  it('a wait is the turn of the buyer until its last day; two sizes are always ours to look at', () => {
    const asked = (h: number) => ({ kind: 'SIZE_CHECK' as const, until: at(h), reason: 'We asked', since: at(-22) })
    expect(first({ wait: asked(40) })).toMatchObject({ kind: 'SIZE_ASKED', turn: 'OTHERS', short: `Asked 22 h ago. Ships as ordered ${momentWords(at(40), NOW)}`, verbs: [{ id: 'release', label: 'Ship as ordered' }, { id: 'write' }] })
    expect(first({ wait: asked(20) }).turn).toBe('YOU')
    expect(first({ wait: asked(40), sizes: { ordered: ['M', 'L'], two: true } })).toMatchObject({ kind: 'TWO_SIZES', turn: 'YOU', title: 'Two sizes, M and L: is that right?' })
    expect(kinds({ wait: asked(40), chat: chat({ wants: { size: 'M', here: 1 } }) }), "the buyer's own words stand instead").toEqual(['WANTS_SIZE'])
    expect(first({ wait: { ...asked(40), kind: 'HOLD', reason: 'Boss looks at it.' } })).toMatchObject({ kind: 'HELD_UNTIL', title: 'On hold: Boss looks at it' })
  })
  it('a parcel on hold: a person, stock that came, a label nobody wrote down', () => {
    expect(first({ hold: { reason: 'Broken zip', kind: 'PERSON' } })).toMatchObject({ kind: 'ON_HOLD', title: 'On hold: Broken zip', verbs: [{ id: 'release' }, { id: 'write' }] })
    expect(first({ hold: { reason: 'Waiting for stock', kind: 'STOCK' } })).toMatchObject({ kind: 'ON_HOLD', title: 'The goods are here now: this parcel can go' })
    expect(first({ hold: { reason: null, kind: 'LABEL' } })).toMatchObject({ kind: 'LABEL_PROBLEM', tone: 'danger' })
  })
  it('papers: tax code, address, customs; the parcel of a company can still get its label', () => {
    expect(first({ taxMissing: true })).toMatchObject({ kind: 'TAX_CODE', tone: 'neutral', verbs: [{ id: 'tax' }, { id: 'label' }] })
    expect(first({ address: { gap: 'NUMBER', place: 'Via Prova, Torino' } })).toMatchObject({ title: 'The street number is missing', short: 'Via Prova, Torino. The label can fail', verbs: [{ id: 'ask_address' }, { id: 'address', label: 'Add number' }] })
    expect(first({ customs: { sku: 'TEST-1', country: 'CH', productId: 'p1' } })).toMatchObject({ kind: 'CUSTOMS', verbs: [{ id: 'open_product', about: 'p1' }] })
  })
  it('Amazon ships it, it is cancelled, or it is gone: nothing of the parcel waits', () => {
    const all: Partial<NeedFacts> = { stock: { short: [line()], part: false, mcf: false }, risk: { why: [] }, address: { gap: 'STREET', place: '' }, wait: { kind: 'HOLD', until: at(5), reason: 'x', since: null } }
    expect([kinds({ ...all, ships: 'AMAZON' }), kinds({ ...all, closed: true }), kinds({ ...all, left: true })]).toEqual([[], [], []])
  })
})

describe('the list', () => {
  it('what ends first stands first; the same moment: red before amber; no time last', () => {
    const rows = [{ by: null, tone: 'danger' as const }, { by: at(5).toISOString(), tone: 'warning' as const }, { by: at(5).toISOString(), tone: 'danger' as const }, { by: at(-1).toISOString(), tone: 'neutral' as const }]
    expect([...rows].sort(byUrgency)).toEqual([rows[3], rows[2], rows[1], rows[0]])
  })
  it('every reason stands in exactly one chip, and every right of a button is a real one', () => {
    const all = NEED_CHIPS.flatMap((chip) => chip.kinds)
    expect(new Set(all).size).toBe(all.length)
    for (const kind of all) expect(chipOf(kind as NeedKind)).toBeTruthy()
    expect(Object.values(VERB_RIGHT).filter((right) => !(Object.values(FEATURES) as string[]).includes(right!))).toEqual([])
  })
})

describe('one state per order', () => {
  it.each([
    [{ status: 'CANCELLED', closed: true }, 'CANCELLED'], [{ status: 'DELIVERED', left: true }, 'DELIVERED'], [{ status: 'SHIPPED', left: true }, 'SHIPPED'], [{ status: 'PENDING', left: true }, 'SHIPPED'], [{ status: 'AWAITING_PAYMENT', closed: true }, 'NOT_PAID'],
    [{ ships: 'AMAZON' }, 'PENDING'], [{ status: 'PARTIALLY_SHIPPED' }, 'PART_LEFT'], [{ cancel: { state: 'ASKED', since: null } }, 'CANCEL_ASKED'], [{ wait: { kind: 'SIZE_CHECK', until: at(9), reason: '', since: null } }, 'WAITS_SIZE'],
    [{ hold: { reason: null, kind: 'STOCK' } }, 'NO_STOCK'], [{ hold: { reason: null, kind: 'PERSON' } }, 'ON_HOLD'], [{ hasLabel: true }, 'LABEL_READY'], [{ stock: { short: [line()], part: false, mcf: false } }, 'NO_STOCK'], [{}, 'TO_SHIP'],
  ] as Array<[Partial<NeedFacts>, string]>)('%j → %s', (over, state) => {
    expect(orderStateOf(f(over))).toBe(state)
    expect(ORDER_STATE_WORDS[orderStateOf(f(over))].words).toBeTruthy()
  })
})
