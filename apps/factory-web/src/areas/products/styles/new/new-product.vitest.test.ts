import { ApiError } from '../../../../lib/api/errors'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { createTranslator } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { offerSchema, openSchema } from './api'
import { BORA, HOODIE, MADE, OFFER, OPEN, RACE, TEAM } from './fixtures'
import { offeredTo, answerOf, declarationStopOf, coloursOf, asksOf, certificateOf, fillBodyOf, footOf, heldOf, likeBodyOf, madeWords, NEW_NS, newForm, ownCustomerOf, partRows, shownWider, withPart, withProduct, withWay, sizingOf, TO_MEASURE, protectionOf } from './model'
import { placeOf } from './use-still-open'
import { NewProductWindow, type NewProductModel } from './view/NewProductWindow'
import { StillOpenCard } from './view/StillOpenCard'

// The window draws in the page's body: here in place, so its words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** "A new product": like one we make, from a customer's design, or empty; and what is still open on a product. Made-up products. */
const t = createTranslator('en', CATALOGUE.en[NEW_NS]!)
const like = { ...withProduct(newForm(), RACE), name: 'Race suit 2027' }
const nothing = () => undefined
const actions = { onForm: nothing, onFind: nothing, onChoosing: nothing, onMake: nothing, onLater: nothing, onClose: nothing }
const kinds = [{ id: RACE.kindId!, name: 'Race suit', productType: 'SUIT' as const }]
const model = (over: Partial<NewProductModel> = {}): NewProductModel => ({ form: like, offer: OFFER, find: '', choosing: false, kinds, lists: [{ id: 'l1', name: 'EU', codes: ['48', '50', '52', '54'] }], heldAt: 'NAME', customers: [{ id: 'p1', name: 'Demo Riders' }], busy: false, held: null, tried: false, problem: null, ...over })
const drawn = (over: Partial<NewProductModel> = {}, locale: 'en' | 'it' = 'en') => textOf(render(createElement(NewProductWindow, { model: model(over), actions }), locale))
const NONE = { kinds: 1, scales: 1 }
/** The window's button shows that it works: it takes no press now, and says so. */
const BUSY = /<button[^>]*aria-busy="true"/

describe('like one we make', () => {
  it('opens on it, everything ticked but the pictures; a picked product brings its customer and its kind', () => {
    const form = newForm()
    expect(form.way).toBe('LIKE')
    expect([...form.parts].sort()).toEqual(['BOM', 'COLOURS', 'LABELS', 'MEASUREMENTS', 'ROUTING'])
    expect(withProduct(form, TEAM)).toMatchObject({ fromId: 'ts04', brandPartyId: 'p2', kindId: TEAM.kindId })
  })

  it('opened from an order or a quote: with the name that was typed there, for their customer, also when it is like another one’s', () => {
    const club = { id: 'club', name: 'Made-up club' }
    const form = newForm({ name: 'Race jacket', customer: club })
    expect(form).toMatchObject({ name: 'Race jacket', brandPartyId: 'club', way: 'LIKE' })
    const picked = withProduct(form, TEAM)
    expect(picked).toMatchObject({ fromId: 'ts04', brandPartyId: 'club' })
    // A plain customer is nobody's brand: the server is told that their order asks for it.
    expect(ownCustomerOf(picked)).toEqual({ ownCustomer: true })
    expect(likeBodyOf(picked, OFFER, t)).toMatchObject({ brandPartyId: 'club', ownCustomer: true })
    // The person makes it for everybody after all.
    expect(ownCustomerOf({ ...picked, brandPartyId: null })).toEqual({})
    expect(ownCustomerOf(withProduct(newForm(), TEAM))).toEqual({})
    expect(drawn({ form: picked })).toContain('Made-up club')
  })

  it('says first which product, then which name; nothing else is asked', () => {
    expect(heldOf(newForm(), OFFER, NONE)).toBe('held.product')
    expect(heldOf({ ...like, name: '  ' }, OFFER, NONE)).toBe('held.name')
    expect(heldOf(like, OFFER, NONE)).toBeNull()
  })

  it('says what comes along: a box only for what can be left out, the sizes always come', () => {
    const rows = partRows(RACE, like, t)
    expect(rows.map((row) => [row.key, row.words, row.ticked])).toEqual([
      ['SIZES', '44 to 60 · made to measure', null],
      ['ROUTING', '6 steps', true],
      ['BOM', '14 materials', true],
      ['COLOURS', '3 colours', true],
      ['LABELS', 'Demo label, class AA', true],
      ['PICTURES', 'none yet, add them any time', false],
    ])
    expect(partRows(HOODIE, withProduct(newForm(), HOODIE), t).filter((row) => row.ticked === null).map((row) => row.key)).toEqual(['SIZES', 'ROUTING', 'COLOURS', 'LABELS', 'PICTURES'])
  })

  it('sends the product, the name, for whom and the ticked parts; the kind only when it is another one', () => {
    expect(likeBodyOf(like, OFFER, t)).toEqual({ fromStyleId: 'rs26', name: 'Race suit 2027', brandPartyId: null, parts: ['COLOURS', 'ROUTING', 'BOM', 'LABELS', 'MEASUREMENTS'] })
    expect(likeBodyOf(withPart({ ...like, kindId: 'other' }, 'BOM', false), OFFER, t)).toMatchObject({ kindId: 'other', parts: ['COLOURS', 'ROUTING', 'LABELS', 'MEASUREMENTS'] })
    expect(likeBodyOf({ ...withProduct(newForm(), HOODIE), name: 'Hoodie two' }, OFFER, t)!.parts).not.toContain('MEASUREMENTS')
  })

  it('one customer’s own product copied for everybody, or for another customer, is said before the press', () => {
    const team = { ...withProduct(newForm(), TEAM), name: 'Team suit two' }
    expect(shownWider(TEAM, team)).toBeNull()
    expect(shownWider(TEAM, { ...team, brandPartyId: null })).toBe('Demo Racing')
    expect(drawn({ form: { ...team, brandPartyId: null } })).toContain('This one was made for Demo Racing only.')
    expect(drawn({ form: { ...team, brandPartyId: 'p1' } })).toContain('The new one shows another customer how it is made.')
    expect(drawn({ form: team })).not.toContain('This one was made for')
  })
})

describe('the certificate (law)', () => {
  it('is off at the start; who may say it sees the box, everybody else asks, and none to cover it is said', () => {
    expect(likeBodyOf(like, OFFER, t)).not.toHaveProperty('certificate')
    expect(certificateOf(RACE, OFFER)).toBe('SAY')
    expect(certificateOf(RACE, { ...OFFER, may: { release: true, certificate: false } })).toBe('ASK')
    expect(certificateOf({ ...RACE, certificates: [] }, OFFER)).toBe('NONE')
    expect(certificateOf(TEAM, OFFER)).toBeNull()
    // Picking another product never keeps the tick.
    expect(withProduct({ ...like, certificate: true }, TEAM).certificate).toBe(false)
  })

  it('a person who may not say it never sends it: the question goes to who may', () => {
    const offer = { ...OFFER, may: { release: true, certificate: false } }
    expect(asksOf(like, offer, 'Race suit 2027', t)).toEqual([{ what: 'CERTIFICATE', title: 'Does the certificate of Race suit 2026 cover the new product Race suit 2027 too?' }])
    expect(asksOf({ ...like, askCertificate: false }, offer, 'x', t)).toEqual([])
    const text = drawn({ offer })
    expect(text).toContain('Ask Quality: does the certificate cover it too?')
    expect(text).not.toContain('The certificate covers it too')
  })
})

describe('who may not release', () => {
  const offer = { ...OFFER, may: { release: false, certificate: false } }
  it('the production manager gets one card, and the window says it before the press', () => {
    expect(asksOf(like, offer, 'Race suit 2027', t)[0]).toEqual({ what: 'RELEASE', title: 'Look at the new product Race suit 2027 and put it into use' })
    expect(footOf(like, offer, t)).toBe('The production manager gets a card and puts it into use. Undo: until the first order.')
    expect(footOf(like, OFFER, t)).toBe('It can be ordered at once. Undo: until the first order.')
    expect(footOf(withPart(like, 'COLOURS', false), OFFER, t)).toContain('Without a colour it stays a draft.')
    // What the law asks is said before the press: protective clothing needs its leather.
    expect(footOf(withPart(like, 'BOM', false), OFFER, t)).toContain('without its leather stays a draft (law)')
    expect(footOf(withPart({ ...withProduct(newForm(), TEAM), name: 'x' }, 'BOM', false), OFFER, t)).toContain('It can be ordered at once.')
  })
})

describe('from a customer’s design', () => {
  const form = { ...withWay(newForm(), 'DESIGN', OFFER), fromId: 'rs26' }
  it('the first design is picked, the app’s guess stands under it, and only how it is made comes along', () => {
    expect(form.designId).toBe('d1')
    const text = drawn({ form })
    expect(text).toContain('2 designs of customers wait.')
    expect(text).toContain('Demo Riders · from their order SO-0110 · 2 pictures')
    expect(text).toContain('the app’s guess, same kind')
    expect(fillBodyOf(form, OFFER, t)).toEqual({ fromStyleId: 'rs26', parts: ['ROUTING', 'BOM', 'LABELS', 'MEASUREMENTS'] })
  })

  it('says that only this customer sees it, and that there is no Undo', () => {
    expect(footOf(form, OFFER, t)).toBe('Only Demo Riders sees and orders it. There is no Undo: change it later on its page.')
    expect(heldOf({ ...form, fromId: null }, OFFER, NONE)).toBe('held.like')
    expect(drawn({ form: { ...form, designId: null }, offer: { ...OFFER, designs: [] } })).toContain('No design of a customer waits.')
    // Opened from an order or a quote: only that customer's; opened from Products: everybody's.
    const theirs = OFFER.designs[0]!.customer!.id
    expect(offeredTo(OFFER, theirs).designs.every((design) => design.customer?.id === theirs)).toBe(true)
    expect(offeredTo(OFFER, 'somebody-else').designs).toEqual([])
    expect(offeredTo(OFFER, null)).toBe(OFFER)
  })
})

describe('empty', () => {
  it('asks a name, a kind and if it protects the rider, nothing else; no answer is chosen for the person', () => {
    const form = withWay(newForm(), 'EMPTY', OFFER)
    expect(heldOf(form, OFFER, NONE)).toBe('held.name')
    expect(heldOf({ ...form, name: '¿?' }, OFFER, NONE)).toBe('held.letters')
    expect(heldOf({ ...form, name: 'New hood' }, OFFER, NONE)).toBe('held.kind')
    expect(form.protects).toBeNull()
    expect(heldOf({ ...form, name: 'New hood', kindId: 'k' }, OFFER, { kinds: 1, scales: 1 })).toBe('held.protects')
    for (const protects of [true, false]) expect(heldOf({ ...form, name: 'New hood', kindId: 'k', protects }, OFFER, { kinds: 1, scales: 1 })).toBeNull()
    expect(heldOf({ ...form, name: 'New hood', kindId: 'k', protects: false }, OFFER, { kinds: 1, scales: 0 })).toBe('held.scale')
    expect(drawn({ form })).toContain('Does it protect the rider?')
    expect(drawn({ form: { ...form, name: 'New hood', kindId: 'k' }, held: 'Say if it protects the rider first.', heldAt: 'PROTECTS', tried: true })).toContain('Say if it protects the rider first.')
    expect(drawn({ form })).not.toContain('Comes along from')
  })

  it('the answer is what it says: the category of the factory\u2019s own kind, else category II; "no" is not protective', () => {
    const plain = { ppeStandard: null, ppeClass: null }
    expect(protectionOf(true, undefined)).toEqual({ ppeCategory: 'CATEGORY_II', ...plain })
    expect(protectionOf(true, { says: 'CATEGORY_III' })).toEqual({ ppeCategory: 'CATEGORY_III' })
    expect(protectionOf(true, { says: 'NOT_PPE' })).toEqual({ ppeCategory: 'CATEGORY_II', ...plain })
    expect(protectionOf(false, { says: 'CATEGORY_II' })).toEqual({ ppeCategory: 'NOT_PPE', ...plain })
  })

  it('a "no" of riding clothing that this person may not say: who may, and the product all the same, with the question open', () => {
    const refusal = (path: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path, message: 'x' }])
    expect([declarationStopOf(refusal('check/PROTECTION_GOES')), declarationStopOf(refusal('override/PROTECTION_GOES')), declarationStopOf(refusal('body/code')), declarationStopOf(new Error('x'))]).toEqual(['STOP', 'ASK', null, null])
    const form = { ...withWay(newForm(), 'EMPTY', OFFER), name: 'New jacket', kindId: 'k', protects: false }
    expect(drawn({ form, problem: 'Only a person who keeps the declarations says it.', later: true })).toContain('Make it, they answer later')
    expect(drawn({ form, problem: 'Another problem.' })).not.toContain('Make it, they answer later')
    // "Later" is said aloud, also with a kind that says "yes" by itself.
    expect(answerOf(false, { says: 'CATEGORY_II' }, true)).toEqual({ protectionSaid: false })
    expect(answerOf(true, { says: 'CATEGORY_III' }, false)).toEqual({ ppeCategory: 'CATEGORY_III' })
  })

  it('what its fields show is what it gets: the first size list with its middle as the base, or made to measure with no size', () => {
    const form = withWay(newForm(), 'EMPTY', OFFER)
    const lists = [{ id: 'l1', name: 'EU', codes: ['48', '50', '52', '54'] }, { id: 'l2', name: 'Letters', codes: ['S', 'M', 'L'] }]
    expect(sizingOf(form, lists)).toEqual({ sizeScaleId: 'l1', sizes: ['48', '50', '52', '54'], baseSize: '50', mtmAllowed: false })
    expect(sizingOf({ ...form, sizing: 'l2' }, lists)).toMatchObject({ sizes: ['S', 'M', 'L'], baseSize: 'M' })
    expect(sizingOf({ ...form, sizing: TO_MEASURE }, lists)).toEqual({ sizeScaleId: 'l1', sizes: [], baseSize: null, mtmAllowed: true })
    expect(sizingOf(form, [])).toBeNull()
    expect(drawn({ form })).toContain('48 to 54')
    expect(coloursOf('Black, rosso corsa,, black ; Rosso-corsa')).toEqual([{ code: 'BLACK', name: 'Black' }, { code: 'ROSSOCORSA', name: 'rosso corsa' }, { code: 'ROSSOCORSA2', name: 'Rosso-corsa' }])
  })

  it('while its lists come the button shows that it works, so no press is lost; the other ways need no list', () => {
    const form = { ...withWay(newForm(), 'EMPTY', OFFER), name: 'New hood', kindId: 'k' }
    const act = (over: Partial<NewProductModel>) => render(createElement(NewProductWindow, { model: model(over), actions }), 'en')
    expect(act({ form, lists: null, reading: true })).toMatch(BUSY)
    expect(act({ form, reading: false })).not.toMatch(BUSY)
    expect(act({})).not.toMatch(BUSY)
  })

  it('says what is missing at its own field', () => {
    const form = { ...withWay(newForm(), 'EMPTY', OFFER), name: 'New hood' }
    expect(drawn({ form, tried: true, held: 'Choose its kind first.', heldAt: 'KIND' })).toMatch(/Kind.*Choose its kind first\./s)
  })
})

describe('what is said after the press', () => {
  it('made and in use; still a draft; who was asked; what stayed behind', () => {
    expect(madeWords(MADE, 'LIKE', t)).toBe('Race suit 2027 is made. It can be ordered now.')
    expect(madeWords({ ...MADE, released: false, asked: [{ what: 'RELEASE', name: 'Mario Made-up' }] }, 'LIKE', t)).toBe('Race suit 2027 is made. Mario Made-up was asked to put it into use.')
    expect(madeWords({ ...MADE, released: false, asked: [{ what: 'RELEASE', name: null }] }, 'LIKE', t)).toContain('Nobody may put it into use yet')
    expect(madeWords({ ...MADE, released: false, askFailed: true }, 'DESIGN', t)).toBe('Race suit 2027 is filled in. It is still a draft: its page says what is missing. The card could not be written: ask on its page.')
    expect(madeWords({ ...MADE, notes: ['a note'] }, 'LIKE', t)).toContain('Some parts could not come along')
  })
})

describe('what is still open on a product', () => {
  const card = (over: Partial<Parameters<typeof StillOpenCard>[0]> = {}, locale: 'en' | 'it' = 'en') =>
    textOf(render(createElement(StillOpenCard, { read: { status: 'ready', value: OPEN }, mayFill: true, asking: null, hrefOf: (row) => placeOf(row, '/w/demo', 's1'), styleHref: (id) => `/w/demo/products/styles/${id}`, actions: { onRetry: nothing, onFill: nothing, onAsk: nothing, onRelease: nothing, onColour: nothing, onLabel: nothing }, ...over }), locale))

  it('each thing says what it stops and who solves it: a button, a press that asks, or a name', () => {
    const text = card()
    expect(text).toMatch(/Certificate.*stops the first print \(law\).*Ask Quinn Quality/s)
    expect(text).toMatch(/Something does not fit.*A made-up check\..*stays a draft until then.*Look…/s)
    expect(text).toMatch(/Put into use.*the print asks first.*Put it into use…/s)
    expect(text).toMatch(/Price.*stops nothing.*Otto Owner does it/s)
    expect(text).toContain('All the rest came from Race suit 2026')
  })

  it('who types prices types the first one here; without that window the page of the agreed prices', () => {
    const things = [{ ...OPEN.things.find((row) => row.code === 'PRICE')!, mine: true }]
    const draw = (onPrice?: () => void) => render(createElement(StillOpenCard, { read: { status: 'ready', value: { ...OPEN, things } }, mayFill: true, asking: null, hrefOf: (row) => placeOf(row, '/w/demo', 's1'), styleHref: () => '', actions: { onRetry: nothing, onFill: nothing, onAsk: nothing, onRelease: nothing, onColour: nothing, onLabel: nothing, onPrice } }), 'en')
    expect(draw(nothing)).toMatch(/<button[^>]*>(?:<[^>]*>)*Type it…/)
    expect(draw(nothing)).not.toContain('/finance/agreed-prices')
    expect(draw()).toContain('href="/w/demo/finance/agreed-prices"')
  })

  it('an empty draft of an order is filled from here; nothing open is one sentence', () => {
    const waits = { status: 'ready' as const, value: { ...OPEN, waits: true, like: null } }
    expect(card({ read: waits })).toContain('Fill it…')
    expect(card({ read: waits, mayFill: false })).not.toContain('Fill it…')
    expect(card({ read: { status: 'ready', value: { ...OPEN, things: [], like: null } } })).toContain('Nothing is open.')
    expect(card({ read: { status: 'ready', value: { ...OPEN, things: [], like: null } } }, 'it')).toContain('Non manca niente.')
  })

  it('every thing has a place where it is filled in', () => {
    for (const code of ['SIZES', 'CLASS', 'LEATHER', 'CHECK', 'CERTIFICATE', 'PICTURE', 'PRICE', 'MATERIALS', 'ROUTE'] as const) expect(placeOf({ code }, '/w/demo', 's1'), code).toMatch(/^\/w\/demo\//)
    expect(placeOf({ code: 'SIZES' }, '/w/demo', 's1')).toContain('tab=sizes')
    expect(placeOf({ code: 'LEATHER' }, '/w/demo', 's1')).toContain('tab=made')
    // The page's own windows: a colour, putting it into use, and the label (a version in use is frozen: its papers' tab has nothing to press).
    for (const code of ['RELEASE', 'COLOURWAY', 'LABEL'] as const) expect(placeOf({ code }, '/w/demo', 's1')).toBeNull()
  })
})

describe('the answers of the server', () => {
  it('take no amount: a price or a cost in the answer would be refused by nobody, so none is named', () => {
    const shape = JSON.stringify([offerSchema.shape, openSchema.shape].map((one) => Object.keys(one)))
    expect(shape).not.toMatch(/amount|cost|unitPrice|margin/i)
    expect(offerSchema.parse(OFFER).products).toHaveLength(3)
    expect(BORA.customer?.name).toBe('Demo Riders')
  })
})
