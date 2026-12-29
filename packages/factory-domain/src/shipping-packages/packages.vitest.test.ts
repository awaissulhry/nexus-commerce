import { describe, expect, it } from 'vitest'
import { partnerSentence } from '../portal/notifications/messages'
import { UNDO_NOTICE_EVENTS } from '../portal/notifications/undo-wait'
import { addressProblems, afterPicks, asksCustomer, changesOf, lineAnswerProblems, priceAsks, sameWay, somethingGoes, wantedDayProblems, waysOf, type HeaderNow, type LineAnswerInput } from './answers'
import { differenceOf, type PackagePicture } from './picture'
import { ALIKE_MAX, isSameKind, isSamePiece, kindOfGarment, needsCustomer, otherPieces, proposalsFor, type MissingPiece, type OwnPiece, type ProposeFacts } from './proposals'
import { benchPieces, boxStage, customerMay, hasLeft, heldPieces, isPacked, leavingDay, mayMove, officeMay, packerHolds, PACKER_HOLDS_MS, pieceKey, sendsNow, stageOf, stillAhead, stillHere, waitsFor, without, type PackageBox, type PackageLineFacts } from './rules'
import { courierCodeOf, courierNames, freightShares, NO_RULE, ruleFor, transportByOf, transportOf, unbilledOf, type ChargingBox } from './transport'
import { changeWaitsIn, changeWaitsWords, namesAnotherCustomer, packageNoticeWords } from './words'

/** The rules of packages, without a database. Every name, number and day is made up. */

const TODAY = '2026-12-22'
const hoodie = { styleId: 'hoodie', colourwayId: 'grey', size: 'L', kind: 'type:hoodies', madeToMeasure: false }
const missing = (more: Partial<MissingPiece> = {}): MissingPiece => ({ salesOrderLineId: 'o15', ...hoodie, quantity: 4, ready: 0, readyOn: '2026-12-28', nearlyDone: false, ...more })
const own = (id: string, more: Partial<OwnPiece> = {}): OwnPiece => ({ salesOrderLineId: id, ...hoodie, ready: 9, ...more })
const facts = (more: Partial<ProposeFacts> = {}): ProposeFacts => ({ today: TODAY, wantedOn: null, whenNotReady: 'ASK', justTell: false, othersGo: true, ...more })
const kinds = (piece: MissingPiece, pieces: readonly OwnPiece[], more: Partial<ProposeFacts> = {}) => proposalsFor(piece, pieces, facts(more)).map((proposal) => (proposal.instead ? `${proposal.kind}:${proposal.instead.salesOrderLineId}` : proposal.kind))

const line = (more: Partial<PackageLineFacts> = {}): PackageLineFacts => ({ id: 'l1', place: 'FACTORY', salesOrderLineId: 'o15', size: 'L', quantity: 4, answer: null, keeps: null, instead: null, waitUntil: null, offers: [], ...more })
const box = (more: Partial<PackageBox> = {}): PackageBox => ({ place: 'FACTORY', status: 'DRAFT', boxed: 0, labelled: false, sentOn: false, ...more })

describe('what may stand in for a piece', () => {
  it('the same product, colour and size is the same piece; made to measure never is', () => {
    expect(isSamePiece(hoodie, { ...hoodie })).toBe(true)
    expect(isSamePiece(hoodie, { ...hoodie, colourwayId: 'black' })).toBe(false)
    expect(isSamePiece({ ...hoodie, madeToMeasure: true }, { ...hoodie, madeToMeasure: true })).toBe(false)
  })

  it('a T-shirt is not a hoodie, although both are the garment kind "other"', () => {
    const kindOf = (productTypeProfileId: string | null, productType = 'OTHER') => kindOfGarment({ productType, productTypeProfileId })
    expect(isSameKind(hoodie, { ...hoodie, styleId: 'shirt', kind: kindOf('shirts') })).toBe(false)
    expect(isSameKind({ ...hoodie, kind: kindOf('hoodies') }, { ...hoodie, styleId: 'zip', kind: kindOf('hoodies') })).toBe(true)
    // Nobody said what they are: only the same product is of its kind.
    expect(kindOf(null)).toBeNull()
    expect(isSameKind({ ...hoodie, kind: null }, { ...hoodie, styleId: 'zip', kind: null })).toBe(false)
    expect(isSameKind({ ...hoodie, kind: null }, { ...hoodie, colourwayId: 'black', kind: null })).toBe(true)
    // A jacket is a jacket, whatever its product type.
    expect(kindOf('racing', 'JACKET')).toBe(kindOf(null, 'JACKET'))
  })
})

describe('what the app proposes', () => {
  it('nothing is missing: nothing is proposed', () => {
    expect(kinds(missing({ ready: 4 }), [own('o16')])).toEqual([])
  })

  it('the same piece of another order first, then waiting when it is soon, another colour, another product of its kind, without', () => {
    const pieces = [own('zip', { styleId: 'zip' }), own('black', { colourwayId: 'black' }), own('same')]
    expect(kinds(missing({ readyOn: '2026-12-24' }), pieces)).toEqual(['SAME_PIECE:same', 'WAIT', 'REPLACE:black', 'REPLACE:zip', 'WITHOUT'])
    // Not soon: the piece that is alike comes before the waiting.
    expect(kinds(missing(), pieces)).toEqual(['SAME_PIECE:same', 'REPLACE:black', 'REPLACE:zip', 'WAIT', 'WITHOUT'])
  })

  it('never a piece of another kind, of another size, or fewer than are missing', () => {
    expect(kinds(missing(), [own('shirt', { styleId: 'shirt', kind: 'type:shirts' }), own('xl', { size: 'XL' }), own('few', { colourwayId: 'black', ready: 3 })])).toEqual(['WAIT', 'WITHOUT'])
  })

  it('one row for each product and colour, and only so many', () => {
    const colours = ['a', 'b', 'c', 'd', 'e'].map((colourwayId) => own(colourwayId, { colourwayId }))
    expect(kinds(missing(), [...colours, own('a2', { colourwayId: 'a', ready: 20 })]).filter((kind) => kind.startsWith('REPLACE'))).toHaveLength(ALIKE_MAX)
    expect(kinds(missing(), [own('a', { colourwayId: 'a' }), own('a2', { colourwayId: 'a', ready: 20 })]).filter((kind) => kind.startsWith('REPLACE'))).toEqual(['REPLACE:a2'])
  })

  it('what the customer said it wants comes first and asks nobody', () => {
    const black = own('black', { colourwayId: 'black' })
    expect(kinds(missing(), [black], { whenNotReady: 'WAIT' })[0]).toBe('WAIT')
    expect(proposalsFor(missing(), [black], facts({ whenNotReady: 'WAIT' }))[0]!.needsCustomer).toBe(false)
    expect(kinds(missing(), [black], { whenNotReady: 'SEND_REST' })[0]).toBe('WITHOUT')
  })

  it('made to measure: wait, or without it', () => {
    expect(kinds(missing({ madeToMeasure: true }), [own('same'), own('black', { colourwayId: 'black' })])).toEqual(['WAIT', 'WITHOUT'])
  })

  it('a day that has passed is no day to wait for; an empty package is not proposed', () => {
    expect(kinds(missing({ readyOn: '2026-12-01' }), [])).toEqual(['WITHOUT'])
    expect(proposalsFor(missing({ readyOn: '2026-12-01', nearlyDone: true }), [], facts())[0]).toMatchObject({ kind: 'WAIT', waitUntil: null })
    expect(kinds(missing({ readyOn: null }), [], { othersGo: false })).toEqual([])
  })

  it('by hand: only pieces of its kind, other sizes last', () => {
    expect(otherPieces(missing(), [own('xl', { size: 'XL' }), own('shirt', { kind: 'type:shirts', styleId: 'shirt' }), own('black', { colourwayId: 'black' }), own('none', { ready: 0 })]).map((piece) => piece.salesOrderLineId)).toEqual(['black', 'xl'])
  })
})

describe('who must say yes', () => {
  it('another piece always asks; "just tell" counts for waiting and going without only', () => {
    for (const justTell of [true, false]) {
      expect(needsCustomer('REPLACED', { whenNotReady: 'ASK', justTell })).toBe(true)
      expect(needsCustomer('SAME_PIECE', { whenNotReady: 'ASK', justTell })).toBe(false)
      expect(needsCustomer('WAIT_UNTIL', { whenNotReady: 'ASK', justTell })).toBe(!justTell)
      expect(needsCustomer('LEFT_OUT', { whenNotReady: 'ASK', justTell })).toBe(!justTell)
    }
  })

  const header = (more: Partial<HeaderNow> = {}): HeaderNow => ({ courier: 'COURIER', courierName: 'Seed Express', payer: 'CUSTOMER', transportPrice: 2400, wantedOn: '2026-12-22', leavesOn: null, address: 'Seed Shop, Seedtown', ...more })
  const quiet = { whenNotReady: 'ASK', justTell: true } as const

  it('a higher price, another address and another courier ask, also a customer who is only told; a lower price does not', () => {
    expect(asksCustomer(changesOf(header(), header({ transportPrice: 2500 }), [], quiet))).toBe(true)
    expect(asksCustomer(changesOf(header(), header({ address: 'Elsewhere' }), [], quiet))).toBe(true)
    expect(asksCustomer(changesOf(header(), header({ courierName: 'Seed Post' }), [], quiet))).toBe(true)
    expect(asksCustomer(changesOf(header(), header({ transportPrice: 1000 }), [], quiet))).toBe(false)
    expect(priceAsks({ payer: 'CUSTOMER', transportPrice: null }, { payer: 'CUSTOMER', transportPrice: 900 })).toBe(true)
    // The factory was to pick the courier: naming one is no change that asks.
    expect(asksCustomer(changesOf(header({ courier: 'FACTORY_PICKS', courierName: null }), header({ courier: 'FACTORY_PICKS' }), [], quiet))).toBe(false)
  })

  it('a later day is waiting; an offered choice always asks', () => {
    const later = header({ leavesOn: '2026-12-29' })
    expect(asksCustomer(changesOf(header(), later, [], { whenNotReady: 'ASK', justTell: false }))).toBe(true)
    expect(asksCustomer(changesOf(header(), later, [], quiet))).toBe(false)
    expect(asksCustomer(changesOf(header(), header(), [{ id: 'l1', answer: 'WAIT_UNTIL', offers: [{}] }], quiet))).toBe(true)
  })
})

describe('the factory\'s answer and the customer\'s pick', () => {
  const jackets = { salesOrderLineId: 'o16', size: 'L', quantity: 4 }
  const offered = line({
    answer: 'REPLACED',
    keeps: 0,
    instead: jackets,
    offers: [
      { id: 'wait', answer: 'WAIT_UNTIL', instead: null, waitUntil: '2026-12-28' },
      { id: 'without', answer: 'LEFT_OUT', instead: null, waitUntil: null },
    ],
  })
  const suit = line({ id: 'l2', salesOrderLineId: 'o14', quantity: 1, answer: 'KEEP', keeps: 1 })

  it('every offered way can be picked, the factory\'s own first; nothing is offered where nothing is asked', () => {
    expect(waysOf(offered).map((way) => [way.id, way.answer])).toEqual([['l1', 'REPLACED'], ['wait', 'WAIT_UNTIL'], ['without', 'LEFT_OUT']])
    expect(waysOf(suit)).toEqual([])
    expect(waysOf(line({ answer: 'SAME_PIECE', keeps: 0, instead: jackets }))).toEqual([])
  })

  it('a pick is the last word: the line is as it was offered and nothing is open any more', () => {
    expect(afterPicks([offered, suit], [{ lineId: 'l1', offerId: 'wait' }])).toEqual([{ ...offered, answer: 'WAIT_UNTIL', instead: null, waitUntil: '2026-12-28', offers: [] }, suit])
    expect(afterPicks([offered, suit], [])![0]).toMatchObject({ answer: 'REPLACED', instead: jackets, offers: [] })
    expect(afterPicks([offered, suit], [{ lineId: 'l2', offerId: 'wait' }])).toBeNull()
    expect(afterPicks([offered, suit], [{ lineId: 'l1', offerId: 'nobody offered this' }])).toBeNull()
  })

  it('an empty package is no answer', () => {
    expect(somethingGoes(afterPicks([offered], [{ lineId: 'l1', offerId: 'without' }])!)).toBe(false)
    expect(somethingGoes(afterPicks([offered], [{ lineId: 'l1', offerId: 'wait' }])!)).toBe(true)
  })

  it('an answer is well made: whole numbers, never more than is missing, no way twice, no choice where nothing is asked', () => {
    const answer = (more: Partial<LineAnswerInput>): LineAnswerInput => ({ lineId: 'l1', answer: 'REPLACED', keeps: 0, instead: jackets, waitUntil: null, ...more })
    const at = (more: Partial<LineAnswerInput>, of = line()) => lineAnswerProblems(of, answer(more), 'body/lines/0').map((problem) => problem.path.replace('body/lines/0/', ''))
    expect(at({})).toEqual([])
    expect(at({ instead: { ...jackets, quantity: 5 } })).toEqual(['instead/quantity'])
    expect(at({ instead: null })).toEqual(['instead'])
    expect(at({ answer: 'KEEP', keeps: 3, instead: null })).toEqual(['keeps'])
    expect(at({ answer: 'LEFT_OUT', instead: null, waitUntil: '2026-12-28' })).toEqual(['waitUntil'])
    expect(at({ offers: [{ answer: 'WAIT_UNTIL', instead: null, waitUntil: '2026-12-28' }, { answer: 'REPLACED', instead: jackets, waitUntil: null }] })).toEqual(['offers/1'])
    expect(at({ answer: 'SAME_PIECE', offers: [{ answer: 'LEFT_OUT', instead: null, waitUntil: null }] })).toEqual(['offers'])
    expect(at({ answer: 'WAIT_UNTIL', instead: null }, line({ place: 'OUR_WAREHOUSE' }))).toEqual(['answer'])
    expect(sameWay({ answer: 'REPLACED', instead: jackets }, { answer: 'REPLACED', instead: { ...jackets, quantity: 1 } })).toBe(true)
  })
})

describe('the pieces a package holds', () => {
  const jackets = { salesOrderLineId: 'o16', size: 'L', quantity: 4 }
  const held = (state: Parameters<typeof heldPieces>[0], lines: readonly PackageLineFacts[]) => Object.fromEntries([...heldPieces(state, lines)].map(([key, piece]) => [key, piece.quantity]))

  it('asked: what was asked; changed: also every piece that is offered; over: nothing', () => {
    const changed = line({ answer: 'REPLACED', keeps: 0, instead: jackets, offers: [{ id: 'x', answer: 'REPLACED', instead: { ...jackets, salesOrderLineId: 'o17' }, waitUntil: null }] })
    expect(held('ASKED', [line()])).toEqual({ 'o15|L': 4 })
    expect(held('CHANGED', [changed])).toEqual({ 'o15|L': 4, 'o16|L': 4, 'o17|L': 4 })
    expect(held('CONFIRMED', [{ ...changed, offers: [] }])).toEqual({ 'o16|L': 4 })
    expect(held('REFUSED', [changed])).toEqual({})
    expect(held('ASKED', [line({ place: 'OUR_WAREHOUSE' })])).toEqual({})
  })

  it('confirmed: what goes now, and what it waits for', () => {
    const waiting = line({ answer: 'WAIT_UNTIL', keeps: 1, waitUntil: '2026-12-28' })
    expect(sendsNow(waiting)).toEqual([{ salesOrderLineId: 'o15', size: 'L', quantity: 1 }])
    expect(waitsFor(waiting)).toBe(3)
    expect(held('CONFIRMED', [waiting])).toEqual({ 'o15|L': 4 })
    expect(leavingDay({ lines: [waiting], leavesOn: '2026-12-23', wantedOn: null })).toBe('2026-12-28')
    expect(leavingDay({ lines: [line()], leavesOn: null, wantedOn: '2026-12-24' })).toBe('2026-12-24')
  })

  it('the bench may say something about what is in no box yet, and about what waits; not where another piece goes already', () => {
    const boxed = new Map([[pieceKey({ salesOrderLineId: 'o15', size: 'L' }), 3]])
    expect(benchPieces(line({ answer: 'KEEP', keeps: 4 }), boxed)).toBe(1)
    expect(benchPieces(line({ answer: 'WAIT_UNTIL', keeps: 1 }), boxed)).toBe(3)
    expect(benchPieces(line({ answer: 'REPLACED', keeps: 0, instead: jackets }), new Map())).toBe(0)
  })
})

describe('where a package is, and who may do what', () => {
  it('its stage is read from its shipments once it is confirmed', () => {
    expect(stageOf('CONFIRMED', [])).toBe('CONFIRMED')
    expect(stageOf('CONFIRMED', [box({ boxed: 1 })])).toBe('PACKING')
    expect(stageOf('CONFIRMED', [box({ status: 'SHIPPED' }), box()])).toBe('ON_THE_WAY')
    expect(stageOf('CONFIRMED', [box({ status: 'DELIVERED' }), box({ status: 'SHIPPED' })])).toBe('ON_THE_WAY')
    expect(stageOf('CONFIRMED', [box({ status: 'DELIVERED' }), box({ status: 'CANCELLED' })])).toBe('ARRIVED')
    expect(stageOf('CONFIRMED', [box({ status: 'RETURNED' })])).toBe('CAME_BACK')
    expect(stageOf('CHANGED', [box({ status: 'PACKED' })])).toBe('CHANGED')
    // Goods in our warehouse left the factory long ago: they are on their way only once they were sent on.
    expect(boxStage(box({ place: 'OUR_WAREHOUSE', status: 'SHIPPED' }))).toBe('WAITS')
    expect(boxStage(box({ place: 'OUR_WAREHOUSE', status: 'SHIPPED', sentOn: true }))).toBe('ON_THE_WAY')
  })

  it('the price nobody would bill: only when no shipment is left to take it', () => {
    const pays = { state: 'CONFIRMED', payer: 'CUSTOMER', transportPrice: 2400 } as const
    const charging = (more: Partial<ChargingBox> = {}): ChargingBox => ({ ...box(), freightCharge: 0, lines: [{ quantity: 4 }], ...more })
    const goes = [line({ answer: 'KEEP', keeps: 4 })]
    expect(unbilledOf(pays, [charging({ status: 'SHIPPED' })], goes)).toBe(2400)
    expect(unbilledOf(pays, [charging({ status: 'SHIPPED', freightCharge: 2400 })], goes)).toBe(0)
    expect(unbilledOf(pays, [charging({ status: 'SHIPPED', freightCharge: 1000 }), charging({ status: 'CANCELLED', freightCharge: 1400 })], goes)).toBe(1400)
    expect(unbilledOf(pays, [charging({ status: 'SHIPPED' }), charging()], goes)).toBe(0)
    // Its pieces are on no shipment yet: one comes, and takes it.
    expect(unbilledOf(pays, [], goes)).toBe(0)
    // Only goods of our warehouse: their shipments were billed long ago.
    expect(unbilledOf(pays, [charging({ place: 'OUR_WAREHOUSE', status: 'SHIPPED' })], [line({ place: 'OUR_WAREHOUSE', answer: 'KEEP', keeps: 4 })])).toBe(2400)
    expect(unbilledOf({ ...pays, payer: 'FACTORY' }, [charging({ status: 'SHIPPED' })], goes)).toBe(0)
    expect(unbilledOf({ ...pays, state: 'CHANGED' }, [charging({ status: 'SHIPPED' })], goes)).toBe(0)
  })

  it('a day that is over is no day', () => {
    expect([stillAhead('2026-12-21', TODAY), stillAhead(TODAY, TODAY), stillAhead(null, TODAY)]).toEqual([null, TODAY, null])
  })

  it('something of it is still here, a first box left: a shipment in our warehouse is neither until it is sent on', () => {
    expect([stillHere([box({ status: 'PACKED' })]), stillHere([box({ status: 'SHIPPED' })]), stillHere([box({ place: 'OUR_WAREHOUSE', status: 'SHIPPED' })])]).toEqual([true, false, false])
    expect([hasLeft([box({ status: 'PACKED' })]), hasLeft([box({ status: 'SHIPPED' }), box({})]), hasLeft([box({ status: 'CANCELLED' })]), hasLeft([box({ place: 'OUR_WAREHOUSE', status: 'SHIPPED' })])]).toEqual([false, true, false, false])
    expect(officeMay('ON_THE_WAY', true, true)).toMatchObject({ change: true, takeBack: false })
  })

  it('pieces that go no more: the asked one first, then the one instead; a line that waits goes on waiting; only what changes', () => {
    const of = (more: Partial<PackageLineFacts>) => ({ ...line({ quantity: 3 }), ...more })
    const asked = pieceKey(of({}))
    const other = { salesOrderLineId: 'other', size: '52', quantity: 2 }
    expect(without([of({ answer: 'KEEP', keeps: 3 })], new Map([[asked, 1]]))).toMatchObject([{ answer: 'LEFT_OUT', keeps: 2 }])
    expect(without([of({ answer: 'REPLACED', keeps: 1, instead: other })], new Map([[pieceKey(other), 1]]))).toMatchObject([{ answer: 'REPLACED', keeps: 1, instead: { quantity: 1 } }])
    expect(without([of({ answer: 'REPLACED', keeps: 1, instead: other })], new Map([[pieceKey(other), 5]]))).toMatchObject([{ answer: 'LEFT_OUT', keeps: 1, instead: null }])
    expect(without([of({ answer: 'WAIT_UNTIL', keeps: 1, waitUntil: '2026-12-30' })], new Map([[asked, 1]]))).toMatchObject([{ answer: 'WAIT_UNTIL', keeps: 0 }])
    expect(without([of({}), of({ place: 'OUR_WAREHOUSE' })], new Map())).toEqual([])
  })

  it('the customer takes it back until the first piece lies in a box; then it asks to stop it', () => {
    expect(customerMay('CONFIRMED', false)).toMatchObject({ takeBack: true, change: true, stop: false })
    expect(customerMay('PACKING', true)).toMatchObject({ takeBack: false, change: false, stop: true })
    expect(isPacked([box({ labelled: true })])).toBe(true)
    expect(officeMay('PACKING', true, true)).toMatchObject({ takeBack: true, change: true, no: false })
    expect(officeMay('ON_THE_WAY', true, false)).toEqual({ yes: false, change: false, no: false, takeBack: false, openAgain: false })
    expect(officeMay('REFUSED', false, false).openAgain).toBe(true)
  })

  it('the moves of the stored state', () => {
    expect(mayMove('ASKED', 'CONFIRMED')).toBe(true)
    expect(mayMove('CONFIRMED', 'REFUSED')).toBe(false)
    expect(mayMove('TAKEN_BACK', 'REFUSED')).toBe(false)
  })

  it('who opened a box has it for half a day', () => {
    const since = new Date('2026-12-22T08:00:00.000Z')
    expect(packerHolds(since, new Date(since.getTime() + PACKER_HOLDS_MS - 1))).toBe(true)
    expect(packerHolds(since, new Date(since.getTime() + PACKER_HOLDS_MS))).toBe(false)
  })
})

describe('the transport', () => {
  const site = { rule: 'PER_SHIPMENT', amount: 2400, freeFrom: null, currency: 'EUR' } as const
  const of = (more: Partial<Parameters<typeof transportOf>[0]> = {}) => transportOf({ rule: ruleFor(null, null), courier: 'FACTORY_PICKS', ownAccount: false, incoterm: null, freight: site, orderCurrency: 'EUR', ordersNet: 100_000, ...more })

  it('the customer\'s row wins over the company\'s, field by field', () => {
    const company = { ...NO_RULE, couriers: ['Seed Express'], payer: 'CUSTOMER' as const, transportPrice: 1500, justTell: true }
    expect(ruleFor(company, null)).toEqual({ couriers: ['Seed Express'], payer: 'CUSTOMER', transportPrice: 1500, justTell: true, floorAsksCustomer: false })
    expect(ruleFor(company, { ...NO_RULE, justTell: false })).toMatchObject({ payer: 'CUSTOMER', transportPrice: 1500, justTell: false })
    // Who says that this customer pays, and no price, does not take the company's price.
    expect(ruleFor(company, { ...NO_RULE, payer: 'CUSTOMER' }).transportPrice).toBeNull()
  })

  it('its own label, its own account and collecting cost nothing here; else the rule, else the site\'s freight', () => {
    expect(of({ courier: 'OWN_LABEL' })).toEqual({ payer: 'CUSTOMER_ACCOUNT', price: 0, decided: true })
    expect(of({ courier: 'COLLECTS' })).toEqual({ payer: 'FACTORY', price: 0, decided: true })
    expect(of({ ownAccount: true, courier: 'COURIER' })).toEqual({ payer: 'CUSTOMER_ACCOUNT', price: 0, decided: true })
    expect(of({ rule: ruleFor(null, { ...NO_RULE, payer: 'CUSTOMER', transportPrice: 900 }) })).toEqual({ payer: 'CUSTOMER', price: 900, decided: true })
    expect(of()).toEqual({ payer: 'CUSTOMER', price: 2400, decided: true })
    expect(freightShares(2400, 3)).toEqual([2400, 0, 0])
    expect(freightShares(null, 1)).toEqual([0])
  })

  it('nobody chose who pays: the app says so, and never that the factory pays', () => {
    const none = { ...site, rule: 'NONE' } as const
    // A new factory: no rule, and a site that charges nothing by itself, or no site settings at all.
    expect(of({ freight: none })).toEqual({ payer: 'FACTORY', price: 0, decided: false })
    expect(of({ freight: null })).toEqual({ payer: 'CUSTOMER', price: null, decided: false })
    // Orders whose prices follow later: nothing says yet that the customer pays, or does not.
    expect(of({ ordersNet: 0 }).decided).toBe(false)
    // Chosen, for the company or for this one customer; or agreed in the customer's terms.
    expect(of({ freight: none, rule: ruleFor(null, { ...NO_RULE, payer: 'FACTORY' }) })).toEqual({ payer: 'FACTORY', price: 0, decided: true })
    expect(of({ freight: null, rule: ruleFor({ ...NO_RULE, payer: 'CUSTOMER' }, null) })).toEqual({ payer: 'CUSTOMER', price: null, decided: true })
    expect(of({ freight: none, incoterm: 'EXW', courier: 'COURIER' })).toEqual({ payer: 'CUSTOMER_ACCOUNT', price: 0, decided: true })
    // The factory picks the courier: "your courier sends you the bill" would be about no courier of theirs.
    for (const terms of [{ incoterm: 'EXW' }, { ownAccount: true }]) expect(of({ freight: none, ...terms }).decided).toBe(false)
    expect(of({ rule: ruleFor(null, { ...NO_RULE, payer: 'CUSTOMER_ACCOUNT' }) }).decided).toBe(true)
  })

  it('a courier is a name: no connection is needed', () => {
    expect(courierNames([' Seed  Express ', 'seed express', '', 'Seed Post'])).toEqual(['Seed Express', 'Seed Post'])
    expect(courierCodeOf('Nobody knows it')).toBeNull()
    expect([transportByOf('FACTORY_PICKS'), transportByOf('COLLECTS'), transportByOf('OWN_LABEL')]).toEqual([null, 'RECIPIENT', 'CARRIER'])
  })
})

describe('words', () => {
  it('a typed word that names another customer is found whole, without capitals and accents, and only from 3 letters', () => {
    expect(namesAnotherCustomer('Same as for VÓLTA riders, please', ['Volta Riders'])).toBe(true)
    expect(namesAnotherCustomer('A brand new box', ['BRA', 'VR'])).toBe(false)
    expect(namesAnotherCustomer('For VR', ['VR'])).toBe(false)
  })

  it('an address needs a name, a street and a town, unless the customer collects; a day is not past and not a year away', () => {
    const empty = { name: '', lines: ' ', postcode: null, city: '', country: null, phone: null }
    expect(addressProblems(empty, 'COURIER').map((problem) => problem.path)).toEqual(['body/to/name', 'body/to/lines', 'body/to/city'])
    expect(addressProblems(empty, 'COLLECTS')).toEqual([])
    expect(wantedDayProblems('2026-12-21', TODAY)).toHaveLength(1)
    expect(wantedDayProblems('2028-01-01', TODAY)).toHaveLength(1)
    expect(wantedDayProblems(TODAY, TODAY)).toEqual([])
  })

  it('what the customer changed since it asked last', () => {
    const picture = (quantity: number, word: string | null): PackagePicture => ({
      header: { state: 'ASKED', to: { from: 'TYPED', name: 'Seed Shop', lines: '1 Seed Street', postcode: null, city: 'Seedtown', country: null, phone: null }, courier: 'FACTORY_PICKS', courierName: null, labelFileId: null, payer: 'FACTORY', wantedOn: null, leavesOn: null, whenNotReady: 'ASK', word, answerWord: null, refusalCode: null, refusalWords: null },
      lines: [{ ...line({ quantity }), warehouseShipmentId: null, readyOn: null, answeredBy: null }],
    })
    const difference = differenceOf(picture(4, null), picture(3, 'Please hurry'))
    expect([difference.added.length, difference.gone.length, difference.fields]).toEqual([1, 1, ['WORD']])
    expect(differenceOf(picture(4, null), picture(4, null))).toEqual({ added: [], gone: [], fields: [] })
  })

  it('the stop at a shipment whose change waits is read back in both languages', () => {
    for (const seq of [7, null]) for (const locale of ['en', 'it'] as const) expect(changeWaitsIn(changeWaitsWords(seq).en, locale)).toBe(changeWaitsWords(seq)[locale])
    expect(changeWaitsIn('Something else.', 'it')).toBeNull()
  })

  it('the customer\'s notices say its own number, the day, the courier and the reason, in its language; no part is left open', () => {
    const say = (messageKey: string, params: unknown, locale: 'en' | 'it') => partnerSentence({ messageKey, recordLabel: locale === 'it' ? 'Pacco 7' : 'Package 7', params }, locale, 'Seed Factory', 'Europe/Rome')
    expect(say('portal.package.yes', { leavesOn: '2026-12-22' }, 'en')).toBe('We said yes to Package 7. It leaves on 22 Dec')
    expect(say('portal.package.yes', { leavesOn: null }, 'it')).toBe('Abbiamo detto sì a Pacco 7')
    expect(say('portal.package.left', { carrier: 'Seed Express', comesOn: '2026-12-24' }, 'en')).toBe('Package 7 is on its way with Seed Express. It comes on 24 Dec')
    expect(say('portal.package.no', { refusalCode: 'ADDRESS_NOT_CLEAR', refusalWords: null }, 'en')).toBe('We said no to Package 7: The address is not clear. Please write it again.')
    expect(say('portal.package.no', { refusalCode: 'OTHER', refusalWords: 'Il cap manca.' }, 'it')).toBe('Abbiamo detto no a Pacco 7: «Il cap manca.»')
    expect(say('portal.package.as_agreed', { leavesOn: null }, 'en')).toBe('Package 7 goes as you agreed last. Our change is gone: nothing to answer')
    expect(packageNoticeWords({ leavesOn: 'soon', carrier: 3 }, 'en')).toEqual({ leaves: '', carrier: '', comes: '', why: '' })
  })

  it('the notice of an answer waits for the Undo', () => {
    expect(UNDO_NOTICE_EVENTS).toContain('package.moved')
  })
})
