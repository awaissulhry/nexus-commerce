import { describe, expect, it } from 'vitest'
import {
  CARRIERS_OFFLINE, CREATE_LOST, carrierOptions, createAttempt, createBody, createRateHint, createRefusal, createTouched, emptyCreate, exactSku, goodsOf,
  matchPaste, ownLinkHint, problemsWords, productChoices, productSearchPath, readPaste, skuLookupPath, shortLink, withLine, type ProductChoice,
} from './createModel'

const M: ProductChoice = { productId: 'p_m', sku: 'GALE-JKT-BLK-M', title: 'GALE Touring Jacket', image: null }
const L: ProductChoice = { productId: 'p_l', sku: 'GALE-JKT-BLK-L', title: 'GALE Touring Jacket', image: null }

describe('New inbound (I11) — lines', () => {
  it('a product search answer: sellable SKUs only, each once; parents left out', () => {
    expect(productChoices({ items: [
      { id: 'p_m', sku: 'GALE-JKT-BLK-M', name: 'GALE Touring Jacket', imageUrl: 'https://x/m.jpg', isParent: false },
      { id: 'p_parent', sku: 'GALE-JKT', name: 'GALE Touring Jacket', isParent: true },
      { id: 'p_m', sku: 'GALE-JKT-BLK-M', name: 'dup' },
      { id: 'bad' },
    ] })).toEqual([{ productId: 'p_m', sku: 'GALE-JKT-BLK-M', title: 'GALE Touring Jacket', image: 'https://x/m.jpg' }])
    expect(productChoices(null)).toEqual([])
    expect(productSearchPath(' gale ')).toBe('/products/search?search=gale&includeChildren=true&limit=12')
    // IB-7: the database SKU lookup first; its answer has the search's shape, so the same reader takes it.
    expect(skuLookupPath(' GALE-JKT ')).toBe('/fulfillment/inbound/sku-lookup?q=GALE-JKT&limit=12')
    expect(productChoices({ items: [{ id: 'p1', productId: 'p1', sku: 'GALE-JKT-M', name: 'GALE Jacket', imageUrl: null, isParent: false, exact: true }] }))
      .toEqual([{ productId: 'p1', sku: 'GALE-JKT-M', title: 'GALE Jacket', image: null }])
  })

  it('🔴 a delivery without an order names its supplier; our own manufacturing has none; the search asks for that supplier first', () => {
    expect(skuLookupPath('', 20, 'sup/1')).toBe('/fulfillment/inbound/sku-lookup?q=&limit=20&supplierId=sup%2F1')
    expect(productChoices({ items: [{ id: 'p1', sku: 'A', name: 'A', ofSupplier: true }, { id: 'p2', sku: 'B', name: 'B', ofSupplier: false }] }).map((p) => p.ofSupplier)).toEqual([true, undefined])
    const d = { ...emptyCreate('w1'), supplierId: 'sup1', lines: withLine([], M, '3') }
    const out = (type: 'SUPPLIER' | 'MANUFACTURING') => { const r = createBody({ ...d, type }); return r.ok ? r.body.supplierId : 'refused' }
    expect([out('SUPPLIER'), out('MANUFACTURING')]).toEqual(['sup1', undefined])
    expect([createTouched(emptyCreate('w1')), createTouched({ ...emptyCreate('w1'), supplierId: 'sup1' })]).toEqual([false, true])
  })

  it('adding the same product twice keeps one line and adds the quantities', () => {
    let lines = withLine([], M, '10', '42.50')
    lines = withLine(lines, L, '24')
    lines = withLine(lines, M, '14')
    expect(lines.map((l) => [l.sku, l.qty, l.cost])).toEqual([['GALE-JKT-BLK-M', '24', '42.50'], ['GALE-JKT-BLK-L', '24', '']])
  })

  it('paste: SKU, quantity, unit cost in units (not cents); bad lines are said by number, a header is skipped', () => {
    expect(readPaste('sku,qty,cost\nGALE-JKT-BLK-M, 24, 42.50\nGALE-JKT-BLK-L;24;42,50\n\n')).toEqual({
      rows: [{ sku: 'GALE-JKT-BLK-M', qty: 24, cost: '42.50', line: 2 }, { sku: 'GALE-JKT-BLK-L', qty: 24, cost: '42.50', line: 3 }], bad: [],
    })
    expect(readPaste('X, 0\nY, 2.5\nZ, 3, abc\n, 4').bad).toEqual([
      'Line 1 (X): the quantity must be a whole number above 0.',
      'Line 2 (Y): the quantity must be a whole number above 0.',
      'Line 3 (Z): the unit cost "abc" is not an amount like 42.50.',
      'Line 4: no SKU.',
    ])
  })

  it('paste: unknown SKUs are listed and the matched rows wait (nothing is added while any is unknown)', () => {
    const { rows } = readPaste('gale-jkt-blk-m, 2\nNOPE-1, 3\nNOPE-1, 4')
    const found = new Map([['GALE-JKT-BLK-M', M]])
    expect(matchPaste(rows, found)).toEqual({ matched: [{ p: M, row: rows[0] }], unknown: ['NOPE-1'] })
    expect(exactSku([L, M], 'gale-jkt-blk-m')).toBe(M)
    expect(exactSku([L], 'GALE-JKT-BLK')).toBeNull()
  })

  it('goods: the sum of qty × unit cost, and whether every line has a cost', () => {
    const lines = [withLine([], M, '24', '42.50')[0], withLine([], L, '24', '42.50')[0]]
    expect(goodsOf(lines)).toEqual({ cents: 204000, lines: 2, units: 48, costed: true })
    expect(goodsOf([{ ...lines[0], cost: '' }]).costed).toBe(false)
  })
})

describe('New inbound (I11) — the form', () => {
  it('every field the old dialog had goes into the one POST body (cents from units, rate to EUR, warehouse new)', () => {
    const d = {
      ...emptyCreate('wh_main'), type: 'MANUFACTURING' as const, expectedAt: '2026-12-18', reference: ' DRG-INV-88402 ', asnNumber: 'ASN-1',
      carrierCode: 'DHL', trackingNumber: 'JD014600006402', trackingUrl: '', currency: 'USD', rate: '0.921', notes: 'Two cartons',
      extras: { shippingCostCents: '120', customsCostCents: '', dutiesCostCents: '15.5', insuranceCostCents: '0' },
      lines: withLine([], M, '24', '46.15'),
    }
    const out = createBody(d)
    expect(out).toEqual({ ok: true, body: {
      type: 'MANUFACTURING', warehouseId: 'wh_main', reference: 'DRG-INV-88402', asnNumber: 'ASN-1', expectedAt: new Date('2026-12-18T00:00:00').toISOString(),
      carrierCode: 'DHL', trackingNumber: 'JD014600006402', trackingUrl: undefined, notes: 'Two cartons', currencyCode: 'USD', exchangeRate: 0.921,
      shippingCostCents: 12000, dutiesCostCents: 1550, insuranceCostCents: 0,
      items: [{ productId: 'p_m', sku: 'GALE-JKT-BLK-M', quantityExpected: 24, unitCostCents: 4615 }],
    } })
  })

  it('refuses before sending: no warehouse, no lines, a bad quantity, cost, rate or link', () => {
    const line = withLine([], M, '0', 'x')[0]
    const out = createBody({ ...emptyCreate(''), currency: 'USD', rate: '-1', trackingUrl: 'dhl.com/x', lines: [line] })
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.errors).toEqual({
      warehouseId: 'Choose the warehouse it arrives at.', trackingUrl: 'A web link that starts with https://', rate: 'A rate above 0, like 0.9210.',
      [`qty:${line.key}`]: 'A whole number above 0.', [`cost:${line.key}`]: 'An amount like 42.50',
    })
    expect(problemsWords(out.errors)).toBe('5 things need a look')
    const empty = createBody(emptyCreate('wh'))
    expect(empty.ok ? null : empty.errors).toEqual({ lines: 'Add at least one product.' })
    expect(problemsWords({ lines: 'Add at least one product.' })).toBe('Add at least one product.')
  })

  it('EUR needs no rate; a foreign currency without a rate is still allowed (euros wait for it)', () => {
    expect(createRateHint({ currency: 'EUR', rate: '1.0000' })).toBe('1 EUR = 1.0000 EUR. For USD: 1 USD = 0.92 EUR')
    expect(createRateHint({ currency: 'USD', rate: '0.921' })).toBe('1 USD = 0.9210 EUR')
    expect(createRateHint({ currency: 'USD', rate: '' })).toBe('No rate yet: euros cannot be shown. 1 USD = ? EUR')
    const out = createBody({ ...emptyCreate('wh'), currency: 'USD', rate: '', lines: withLine([], M, '1') })
    expect(out.ok && out.body.exchangeRate).toBe(undefined)
  })

  it('carriers: the API list, else the offline list; the own-link hint names the carrier link', () => {
    expect(carrierOptions({ items: [{ code: 'DHL', label: 'DHL Express' }, { code: '' }] })).toEqual([{ value: 'DHL', label: 'DHL Express' }])
    expect(carrierOptions({ nope: 1 })).toEqual(CARRIERS_OFFLINE)
    expect(ownLinkHint('DHL', '', 'DHL Express')).toBe('Empty = we build the DHL Express link from the number')
    expect(ownLinkHint('DHL', 'JD014600005972')).toBe('Empty = https://www.dhl.com/…tracking-id=JD014600005972')
    expect(ownLinkHint('OTHER', '1', 'Other')).toBe('Nexus has no link for Other: paste the tracking link here.')
    expect(ownLinkHint('', '')).toBe('Choose a carrier first, or paste the full tracking link here.')
    expect(shortLink('https://x.it/a')).toBe('https://x.it/a')
  })

  it('touched: something typed asks before closing; the default warehouse alone does not', () => {
    expect(createTouched(emptyCreate('wh'))).toBe(false)
    expect(createTouched({ ...emptyCreate('wh'), reference: 'x' })).toBe(true)
    expect(createTouched({ ...emptyCreate('wh'), lines: withLine([], M) })).toBe(true)
  })

  it('a refused create says the server sentence; 403 names the right', () => {
    expect(createRefusal({ error: 'FBA shipments live in Outbound › FBA shipments', code: 'FBA_MOVED' }, 400)).toBe('FBA shipments live in Outbound › FBA shipments')
    expect(createRefusal(null, 403)).toBe('You need the "Manage inbound" right to make a shipment.')
    expect(createRefusal(null, 500)).toBe('Nexus answered 500. Nothing was made.')
  })
})

describe('New inbound — one idempotency key per Create attempt (IB-5)', () => {
  const body = (qty: string) => {
    const out = createBody({ ...emptyCreate('wh'), lines: withLine([], M, qty, '42.50') })
    if (!out.ok) throw new Error('form')
    return out.body
  }
  it('the same form again (Try again after a lost answer) keeps the key; a changed form gets a new one', () => {
    let n = 0
    const mint = () => `k${++n}`
    const first = createAttempt(null, body('24'), mint)
    expect(first.key).toBe('k1')
    const retry = createAttempt(first, body('24'), mint)
    expect(retry.key).toBe('k1')
    const edited = createAttempt(retry, body('25'), mint)
    expect(edited.key).toBe('k2')
    expect(createAttempt(edited, body('25'), mint).key).toBe('k2')
  })
  it('IB-9: a problem report keeps its key for Try again and gets a new one after an edit', () => {
    let n = 0
    const mint = () => `p${++n}`
    const report = (qty: number) => ({ itemId: 'line_1', reasonCode: 'OVER_SHIP', quantityImpact: -qty })
    const first = createAttempt(null, report(2), mint)
    expect(createAttempt(first, report(2), mint).key).toBe('p1')
    expect(createAttempt(first, report(3), mint).key).toBe('p2')
  })
  it('a lost answer says Try again, plainly', () => {
    expect(CREATE_LOST).toBe('Nexus did not answer. Try again: the same tap is sent again, so it is made once.')
  })
})
