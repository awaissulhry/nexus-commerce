import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FbaSendDraft, FbaSendSku, FbaUnitFacts } from '@nexus/shared/fba-send'

import { startForm, summarize } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { addressLinks, askListingFor, carryFacts, keepTyped, keptTyped, saveWords, saveWeights, shownFacts, takeFacts, typeWeight, weightFields, weightHeld, weightNotes, withFacts } from './unitWeightModel'

/** Easy send, slice 8 — a unit weight Nexus does not know is typed once, in the window, and saved on the product. */

const facts = (over: Partial<FbaUnitFacts> = {}): FbaUnitFacts => ({ weight: null, weightUnclear: null, size: null, sizeUnclear: null, ...over })
const LISTING = { kg: 1.9, source: 'AMAZON_LISTING' as const, words: 'From your Amazon listing: package' }
const SIZE = { lengthCm: 45, widthCm: 35, heightCm: 8, source: 'AMAZON_LISTING' as const, words: 'From your Amazon listing: package' }
const sku = (id: string, over: Partial<FbaSendSku> = {}): FbaSendSku => ({
  productId: id, sku: `GALE-${id}`, msku: `GALE-${id}`, name: 'GALE Jacket', caseSizes: [], unitWeightKg: null, unit: null, unitFacts: facts(),
  onHand: 50, free: 50, freeSealed: [], freeLoose: 50, prepOwner: 'SELLER', labelOwner: 'SELLER', openPlanUnits: 0, ...over,
})
const draftOf = (skus: FbaSendSku[], over: Partial<FbaSendDraft> = {}): FbaSendDraft => ({
  locations: [], markets: [{ code: 'IT', marketplaceId: 'm', name: 'Amazon IT', accountId: 'acc' }], market: 'IT', from: { id: 'l1', code: 'IT-MAIN', name: 'Main', town: 'Rimini', country: 'IT', isDefault: true },
  accountId: 'acc', address: { missing: [], address: null }, readyToShipOn: '2026-12-23', today: '2026-12-22',
  mixedBox: { lengthCm: 60, widthCm: 40, heightCm: 40, emptyKg: 0.7, maxKg: 22.5 }, skus,
  draftId: 'd1', lines: skus.map((s) => ({ productId: s.productId, cases: [], looseUnits: 4 })),
  ...over,
} as unknown as FbaSendDraft)
const fieldsOf = (d: FbaSendDraft, split = false) => weightFields(d, startForm(d).lines, split)

describe('which weights are missing, and how many fields ask for them', () => {
  it('nothing is asked when every product has its weight, or when only whole cases go', () => {
    expect(fieldsOf(draftOf([sku('S', { unitWeightKg: 1.8 })]))).toEqual([])
    const d = draftOf([sku('S')])
    expect(weightFields(d, { S: { productId: 'S', cases: [{ unitsPerCase: 12, cases: 1 }], looseUnits: 0 } }, false)).toEqual([])
  })
  it('four sizes without a weight: ONE field for all four', () => {
    const f = fieldsOf(draftOf([sku('S'), sku('M'), sku('L'), sku('XL')]))
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ label: 'Unit weight · same for all 4 SKUs', productIds: ['S', 'M', 'L', 'XL'], suggestion: null })
  })
  it('one SKU: its own name, no "same for all"', () => {
    expect(fieldsOf(draftOf([sku('S')]))[0].label).toBe('Unit weight · GALE-S')
  })
  it('two suggested weights stay two fields: a suggestion is never put on another SKU', () => {
    const d = draftOf([sku('S', { unitFacts: facts({ weight: LISTING }) }), sku('M', { unitFacts: facts({ weight: { ...LISTING, kg: 2.1 } }) }), sku('L', { unitFacts: facts({ weight: LISTING }) })])
    expect(fieldsOf(d).map((f) => [f.productIds, f.suggestion?.kg])).toEqual([[['S', 'L'], 1.9], [['M'], 2.1]])
  })
  it('split: each SKU has its own field', () => {
    expect(fieldsOf(draftOf([sku('S'), sku('M')]), true).map((f) => f.label)).toEqual(['Unit weight · GALE-S', 'Unit weight · GALE-M'])
  })
  it('a stored weight without a unit is shown as it is, and never replaced by a guess', () => {
    const d = draftOf([sku('S', { unitFacts: facts({ weightUnclear: '0.6 (no unit)' }) })])
    const [f] = fieldsOf(d)
    expect(f.unclear).toBe('0.6 (no unit)')
    expect(shownFacts([f], {}).get('S')).toBeUndefined()
  })
})

describe('what is shown, and what is typed', () => {
  const d = draftOf([sku('S', { unitFacts: facts({ weight: LISTING, size: SIZE }) }), sku('M', { unitFacts: facts({ weight: LISTING, size: SIZE }) })])
  it('the suggestion is the value until someone types', () => {
    expect(shownFacts(fieldsOf(d), {}).get('M')).toEqual({ kg: 1.9, size: { lengthCm: 45, widthCm: 35, heightCm: 8 } })
  })
  it('a typed weight wins for every SKU of its field; a comma is a decimal point', () => {
    const [f] = fieldsOf(d)
    const typed = typeWeight({}, f, 'kg', '2,05')
    expect(shownFacts([f], typed).get('S')?.kg).toBe(2.05)
    expect(shownFacts([f], typed).get('M')?.kg).toBe(2.05)
  })
  it('an emptied or impossible weight is no weight (0 is not a weight)', () => {
    const [f] = fieldsOf(d)
    expect(shownFacts([f], typeWeight({}, f, 'kg', '')).get('S')).toBeUndefined()
    expect(shownFacts([f], typeWeight({}, f, 'kg', '0')).get('S')).toBeUndefined()
    expect(shownFacts([f], typeWeight({}, f, 'kg', 'abc')).get('S')).toBeUndefined()
  })
  it('a size needs its three sides; two sides are no size', () => {
    const [f] = fieldsOf(d)
    expect(shownFacts([f], typeWeight({}, f, 'heightCm', '')).get('S')).toEqual({ kg: 1.9, size: null })
  })
})

describe('the words under the field', () => {
  const [f] = fieldsOf(draftOf([sku('S', { unitFacts: facts({ weight: LISTING }) })]))
  it('where the number comes from; once another is typed, what Amazon says', () => {
    expect(weightNotes(f, {}, false).weight).toBe('From your Amazon listing: package')
    expect(weightNotes(f, typeWeight({}, f, 'kg', '2'), false).weight).toBe('Amazon says 1.9 kg')
  })
  it('a number that is no weight says so; an empty field does not shout', () => {
    expect(weightNotes(f, typeWeight({}, f, 'kg', 'x'), false).error).toBe('A weight in kg, more than 0')
    expect(weightNotes(f, typeWeight({}, f, 'kg', ''), false).error).toBeNull()
  })
  it('while the listing is asked', () => {
    expect(weightNotes(fieldsOf(draftOf([sku('S')]))[0], {}, true).weight).toBe('Asking your Amazon listing…')
  })
})

describe('closing the window loses nothing', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  it('a typed weight waits for its own draft; a browser without storage is no error', () => {
    const store = new Map<string, string>()
    const at = (business: string) => vi.stubGlobal('window', { location: { pathname: `/w/${business}/fulfillment/outbound/fba` }, sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } })
    at('business_a')
    keepTyped('d1', { S: { kg: '1.9' } })
    expect(keptTyped('d1')).toEqual({ S: { kg: '1.9' } })
    expect(keptTyped('d2')).toEqual({})
    at('business_b')
    expect(keptTyped('d1')).toEqual({})
    at('business_a')
    keepTyped('d1', {})
    expect(store.size).toBe(0)
    vi.stubGlobal('window', { sessionStorage: undefined })
    expect(() => keepTyped('d1', { S: { kg: '1' } })).not.toThrow()
    expect(keptTyped('d1')).toEqual({})
  })
})

describe('the send stays blocked until every weight is known', () => {
  const d = draftOf([sku('S'), sku('M')])
  it('held, and it says what is missing', () => {
    const summary = summarize(d, startForm(d))
    expect(weightHeld(summary, fieldsOf(d), {}, null, false)).toBe('Type the unit weight of 2 SKUs')
    expect(weightHeld(summary, fieldsOf(d), {}, null, true)).toBe('Type the unit weight of 2 SKUs, or wait: Nexus is asking your Amazon listing')
  })
  it('without the right to edit products: who can', () => {
    expect(weightHeld(summarize(d, startForm(d)), fieldsOf(d), {}, 'Ask someone who may edit products', false)).toBe('The unit weight of 2 SKUs is missing. Ask someone who may edit products')
  })
  it('a typed weight clears it, and the boxes are counted with it', () => {
    const [f] = fieldsOf(d)
    const now = withFacts(d, shownFacts([f], typeWeight({}, f, 'kg', '1.9')))
    const summary = summarize(now, startForm(now))
    expect(summary.held).toBeNull()
    expect(summary.weightKg).toBeGreaterThan(8 * 1.9)
  })
  it('another reason stays as it is', () => {
    const none = draftOf([sku('S', { unitWeightKg: 1.9 })], { from: null } as Partial<FbaSendDraft>)
    const summary = summarize(none, startForm(none))
    expect(weightHeld(summary, [], {}, null, false)).toBe(summary.held)
  })
})

describe('asking the Amazon listing (up to 8 s): only when a weight is still missing', () => {
  it('only the SKUs with no weight, no suggestion and nothing unclear', () => {
    const d = draftOf([sku('S', { unitWeightKg: 1.8 }), sku('M', { unitFacts: facts({ weight: LISTING }) }), sku('L', { unitFacts: facts({ weightUnclear: '0.6 (no unit)' }) }), sku('XL')])
    expect(askListingFor(d, startForm(d).lines)).toEqual(['XL'])
  })
  it('not without the right to save it, and not from a server that does not send these facts', () => {
    expect(askListingFor(draftOf([sku('S')], { unitFactsBlocked: 'Ask someone who may edit products' }), startForm(draftOf([sku('S')])).lines)).toEqual([])
    const old = draftOf([sku('S', { unitFacts: undefined })])
    expect(askListingFor(old, startForm(old).lines)).toEqual([])
  })
  it('its answer brings only the weights: the numbers on screen stay', () => {
    const d = draftOf([sku('S', { free: 50 })])
    const next = takeFacts(d, draftOf([sku('S', { free: 3, unitFacts: facts({ weight: LISTING }) })]))
    expect(next.skus[0].free).toBe(50)
    expect(next.skus[0].unitFacts?.weight).toEqual(LISTING)
  })
})

describe('the draft read again (a SKU added, another warehouse)', () => {
  it('keeps what the listing said: it is not asked twice', () => {
    const was = draftOf([sku('S', { unitFacts: facts({ weight: LISTING, size: SIZE }) })])
    const next = carryFacts(draftOf([sku('S', { free: 3 }), sku('M')]), was)
    expect(next.skus.map((x) => [x.free, x.unitFacts?.weight?.kg ?? null])).toEqual([[3, 1.9], [50, null]])
  })
  it('a weight the product holds now wins', () => {
    const was = draftOf([sku('S', { unitFacts: facts({ weight: LISTING }) })])
    const stored = { kg: 2, source: 'PRODUCT' as const, words: 'Stored on the product' }
    expect(carryFacts(draftOf([sku('S', { unitWeightKg: 2, unitFacts: facts({ weight: stored }) })]), was).skus[0].unitFacts?.weight).toEqual(stored)
  })
})

describe('said before the press: which weights it will use and save', () => {
  it('one weight for all', () => {
    const d = draftOf([sku('S', { unitFacts: facts({ weight: LISTING }) }), sku('M', { unitFacts: facts({ weight: LISTING }) })])
    expect(saveWords(fieldsOf(d), {})).toBe('Saves 1.9 kg as the unit weight of 2 SKUs.')
  })
  it('several weights, with a size', () => {
    const d = draftOf([sku('S', { unitFacts: facts({ weight: LISTING, size: SIZE }) }), sku('M', { unitFacts: facts({ weight: { ...LISTING, kg: 2.1 } }) })])
    expect(saveWords(fieldsOf(d), {})).toBe('Saves the unit weight of 2 SKUs: 1.9 kg for GALE-S (45 × 35 × 8 cm), 2.1 kg for GALE-M.')
  })
  it('nothing to save: nothing said', () => {
    expect(saveWords([], {})).toBeNull()
    expect(saveWords(fieldsOf(draftOf([sku('S')])), {})).toBeNull()
  })
})

describe('saving them on the products', () => {
  const values = new Map([['S', { kg: 1.9, size: null }], ['M', { kg: 1.9, size: { lengthCm: 45, widthCm: 35, heightCm: 8 } }]])
  const answer = (status: number, body: unknown) => vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
  it('one PATCH, each number with its unit', async () => {
    const send = answer(200, { success: true, updated: 2 })
    expect(await saveWeights(values, 'https://api', send)).toBeNull()
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('https://api/api/products/bulk')
    expect(init.method).toBe('PATCH')
    const { changes } = JSON.parse(String(init.body)) as { changes: Array<{ id: string; field: string; value: unknown }> }
    expect(changes.filter((c) => c.id === 'S')).toEqual([{ id: 'S', field: 'weightValue', value: 1.9 }, { id: 'S', field: 'weightUnit', value: 'kg' }])
    expect(changes.filter((c) => c.id === 'M')).toHaveLength(6)
  })
  it('the weight was right already: that is a success', async () => {
    expect(await saveWeights(values, '', answer(200, { success: true, updated: 0, unchanged: 8 }))).toBeNull()
  })
  it('refused, refused for one SKU, nothing changed, or no answer: the reason, so nothing is sent', async () => {
    expect(await saveWeights(values, '', answer(403, { error: 'You may not edit products' }))).toBe('You may not edit products')
    expect(await saveWeights(values, '', answer(200, { success: true, updated: 1, errors: [{ id: 'M', field: 'weightValue', error: 'Must be a number' }] }))).toBe('Must be a number')
    expect(await saveWeights(values, '', answer(200, { success: true, updated: 0 }))).toBe('The server changed nothing')
    expect(await saveWeights(values, '', vi.fn(async () => { throw new TypeError('Failed to fetch') }))).toBe('The server did not answer. Try again: the same weight can be saved twice.')
  })
  it('200 SKUs with their sizes go in requests of at most 1,000 changes, a SKU never cut in two', async () => {
    const many = new Map(Array.from({ length: 200 }, (_, i) => [`p${i}`, { kg: 1, size: { lengthCm: 1, widthCm: 2, heightCm: 3 } }]))
    const send = answer(200, { success: true, updated: 1 })
    expect(await saveWeights(many, '', send)).toBeNull()
    const sizes = send.mock.calls.map(([, init]) => (JSON.parse(String(init.body)) as { changes: unknown[] }).changes.length)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(1200)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1000)
    expect(sizes.every((n) => n % 6 === 0)).toBe(true)
  })
})

describe('an address that is not complete: a link to the exact setting', () => {
  it('the warehouse, the company, or both', () => {
    expect(addressLinks(['city', 'postalCode'])).toEqual([{ href: '/fulfillment/stock/locations', label: 'Open Locations' }])
    expect(addressLinks(['phoneNumber'])).toEqual([{ href: '/settings/company', label: 'Open Settings › Company' }])
    expect(addressLinks(['name', 'city']).map((l) => l.label)).toEqual(['Open Locations', 'Open Settings › Company'])
    expect(addressLinks([])).toEqual([])
  })
})
