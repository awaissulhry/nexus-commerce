import { describe, expect, it } from 'vitest'
import {
  addProblemBody, emptyDraft, moneyPair, problemActions, problemsOf, problemsSummary, qtyWords, sideWords, statusBody,
  storedAsWords, suggestedCost, type WindowProblem,
} from './problemsModel'
import { centsOf, costingWords, costsBody, costsDirty, costsDraftOf, extrasWords, landedFormat, landedSteps, rateWords, splitOf } from './costsModel'
import { addFileBody, dropHint, EMPTY_FILE, emptyFile, fileRows, removePath, shortUrl, uploadPath, type WindowFile } from './filesModel'
import { historyFilter, historyRows } from './historyModel'
import { isOldFba, oldFbaLines, oldFbaMilestones, oldFbaSubtitle } from './oldFbaModel'
import { actorWords, type WindowLine, type WindowShipment } from './windowModel'

// 14 Dec 2026, 10:45 in Rome.
const NOW = Date.parse('2026-12-14T09:45:00.000Z')

const line = (id: string, sku: string, expected: number, received: number, unitCostCents: number, title = 'GALE Touring Jacket', more: Partial<WindowLine> = {}): WindowLine => ({
  id, sku, quantityExpected: expected, quantityReceived: received, quantityPassed: received, quantityHeld: 0, quantityFailed: 0, quantityScrapped: 0,
  unitCostCents, product: { title, variant: `Black · ${sku.split('-').pop()}`, thumbnailUrl: null }, receipts: [], ...more,
})

type Ship = WindowShipment & { discrepancies?: WindowProblem[]; attachments?: WindowFile[]; shippingCostCents?: number | null; customsCostCents?: number | null; dutiesCostCents?: number | null; insuranceCostCents?: number | null }

const p1: WindowProblem = {
  id: 'p1', inboundShipmentItemId: 'l3', reasonCode: 'QUALITY_ISSUE', quantityImpact: 1, costImpactCents: 4615, description: 'Left sleeve seam open',
  photoUrls: ['a', 'b'], status: 'REPORTED', reportedAt: '2026-12-09T09:05:00.000Z', reportedBy: 'Luca Bianchi',
}
const p5: WindowProblem = {
  id: 'p5', inboundShipmentItemId: 'l4', reasonCode: 'SHORT_SHIP', quantityImpact: 2, costImpactCents: 9230, description: 'Packing list says 8, the carton had 6',
  photoUrls: [], status: 'ACKNOWLEDGED', reportedAt: '2026-12-09T09:40:00.000Z', reportedBy: 'Sara Conti',
}

/** PO-2026-0412 as the isr2 seed reads it: USD at 0.9210, four extras, two problems on lines, three files. */
function po0412(): Ship {
  const l3 = line('l3', 'GALE-JKT-BLK-L', 12, 10, 4615) as WindowLine & { discrepancies: WindowProblem[] }
  l3.discrepancies = [p1]
  const l4 = line('l4', 'GALE-JKT-BLK-XL', 8, 6, 4615, 'GALE Touring Jacket', { receipts: [{ id: 'r7', inboundShipmentItemId: 'l4', quantity: 6, qcStatus: 'PASS', receivedAt: '2026-12-14T09:41:00.000Z', receivedBy: 'Luca Bianchi', stockMovementId: 'SM-88190' }] }) as WindowLine & { discrepancies: WindowProblem[] }
  l4.discrepancies = [p5]
  return {
    id: 'ship_0412', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: 'Expected from PO-2026-0412', version: 5,
    expectedAt: '2026-12-04T23:00:00.000Z', arrivedAt: '2026-12-09T08:31:00.000Z', closedAt: null, currencyCode: 'USD', exchangeRate: '0.921',
    createdAt: '2026-11-21T09:00:00.000Z', updatedAt: '2026-12-14T09:41:00.000Z', deletedAt: null, warehouse: { code: 'IT-MAIN', name: 'Main' },
    purchaseOrder: { poNumber: 'PO-2026-0412' },
    shippingCostCents: 31000, customsCostCents: 9500, dutiesCostCents: 16235, insuranceCostCents: 2700,
    discrepancies: [],
    attachments: [
      { id: 'f1', kind: 'INVOICE', url: 'https://drive.example/isr2/DRG-INV-88119.pdf', filename: 'DRG-INV-88119.pdf', uploadedBy: 'Sara Conti', uploadedAt: '2026-12-08T14:00:00.000Z' },
      { id: 'f3', kind: 'PHOTO', url: 'https://images.example/isr2/blk-l-zip.jpg', filename: 'BLK-L zip broken.jpg', uploadedBy: 'Luca Bianchi', uploadedAt: '2026-12-09T09:04:00.000Z' },
      { id: 'f2', kind: 'PACKING', url: 'https://drive.example/isr2/pl-0412.pdf', filename: 'packing-list-0412.pdf', uploadedBy: 'Sara Conti', uploadedAt: '2026-12-09T08:20:00.000Z' },
    ],
    history: [
      { id: 'h5', action: 'status', before: { status: 'ARRIVED' }, after: { status: 'PARTIALLY_RECEIVED' }, source: 'auto', reason: 'first receipt', at: '2026-12-09T08:31:00.000Z', by: null },
      { id: 'h3', action: 'details', before: { expectedAt: '2026-12-02T23:00:00.000Z' }, after: { expectedAt: '2026-12-04T23:00:00.000Z' }, source: 'page', at: '2026-12-04T15:10:00.000Z', by: { id: 'u1', name: 'Sara' } },
      { id: 'h2', action: 'expected-qty', before: { sku: 'GALE-JKT-BLK-XL', quantityExpected: 10 }, after: { sku: 'GALE-JKT-BLK-XL', quantityExpected: 8 }, source: 'page', at: '2026-12-02T10:00:00.000Z', by: { id: 'u1', name: 'Sara' } },
      { id: 'h1', action: 'status', before: { status: 'DRAFT' }, after: { status: 'SUBMITTED' }, source: 'auto', reason: 'PO sent', at: '2026-11-21T09:00:00.000Z', by: null },
      { id: 'h0', action: 'expected-qty-other', at: '2026-11-21T09:00:00.000Z' },
    ],
    items: [line('l1', 'GALE-JKT-BLK-S', 8, 8, 4615), line('l2', 'GALE-JKT-BLK-M', 12, 12, 4615), l3, l4,
      line('l5', 'XAVIA-GLV-RED-L', 10, 10, 1216, 'XAVIA Summer Gloves'), line('l6', 'AIREON-HLM-WHT-58', 10, 10, 7383, 'AIREON Jet Helmet')],
  }
}

describe('Problems (I14)', () => {
  it('one list of ship and line problems, open first; each card in words with euros first', () => {
    const rows = problemsOf(po0412(), NOW)
    expect(rows.map((r) => r.id)).toEqual(['p1', 'p5'])
    const q = rows[0]
    expect(q).toMatchObject({ reason: 'Quality issue', qty: '1 failed', who: 'Luca Bianchi', text: 'Left sleeve seam open. 2 photos.', pill: { word: 'New' } })
    expect(q.money).toEqual({ main: '€42.50', original: '($46.15)' })
    expect(q.line?.sku).toBe('GALE-JKT-BLK-L')
    expect(rows[1]).toMatchObject({ reason: 'Short', qty: '2 short', pill: { word: 'Acknowledged' } })
  })
  it('the summary: open count, euros at stake, unpriced, and the tab flag', () => {
    const s = po0412()
    expect(problemsSummary(s)).toMatchObject({ open: 2, unpriced: 0, flag: true, atStakeCents: 4250 + 8501 })
    const closed = po0412()
    for (const l of closed.items) for (const p of (l as { discrepancies?: WindowProblem[] }).discrepancies ?? []) p.status = 'RESOLVED'
    expect(problemsSummary(closed)).toMatchObject({ open: 0, flag: false })
  })
  it('the schema sign in words (B4): positive = short, negative = over', () => {
    expect(qtyWords('SHORT_SHIP', 2)).toBe('2 short')
    expect(qtyWords('OVER_SHIP', -2)).toBe('2 over')
    expect(qtyWords('DAMAGED', 3)).toBe('3 damaged')
    expect(qtyWords('LATE_ARRIVAL', null)).toBeNull()
  })
  it('actions by status; a status change sends the status shown', () => {
    expect(problemActions('REPORTED').map((a) => a.label)).toEqual(['Acknowledge', 'Resolve…', 'Waive…', 'Dispute…'])
    expect(problemActions('ACKNOWLEDGED').map((a) => a.label)).toEqual(['Resolve…', 'Waive…', 'Dispute…'])
    expect(problemActions('DISPUTED').map((a) => a.label)).toEqual(['Resolve…', 'Waive…'])
    expect(problemActions('RESOLVED')).toEqual([])
    expect(statusBody('REPORTED', 'WAIVED', ' Under €50 ')).toEqual({ status: 'WAIVED', fromStatus: 'REPORTED', resolutionNotes: 'Under €50' })
    expect(statusBody('REPORTED', 'ACKNOWLEDGED', '')).toEqual({ status: 'ACKNOWLEDGED', fromStatus: 'REPORTED' })
  })
  it('Add a problem: Short / Over + a plain number; the cost asked in euros is stored in the shipment currency', () => {
    const s = po0412()
    const d = { ...emptyDraft(s), itemId: 'l4', qty: '2', cost: '85.00', note: 'Packing list says 8, the carton had 6.' }
    expect(sideWords(d)).toEqual({ strong: '2 units short', rest: '(fewer came than expected)' })
    expect(suggestedCost(d, s)).toEqual({ amount: '85.00', words: '2 × €42.50 unit cost, filled for you' })
    const out = addProblemBody(d, s)
    expect(out).toEqual({ ok: true, body: { reasonCode: 'SHORT_SHIP', itemId: 'l4', quantityImpact: 2, costImpactCents: 9229, description: 'Packing list says 8, the carton had 6.' } })
    expect(storedAsWords(d, s)).toBe("Stored in the shipment's currency: $92.29 at 0.9210")
    const over = addProblemBody({ ...d, reasonCode: 'OVER_SHIP' }, s)
    expect(over.ok && over.body.quantityImpact).toBe(-2)
    const damaged = addProblemBody({ ...d, reasonCode: 'DAMAGED', side: 'over' }, s)
    expect(damaged.ok && damaged.body.quantityImpact).toBe(-2)
    expect(addProblemBody({ ...d, qty: '-2' }, s)).toMatchObject({ ok: false, field: 'qty' })
    expect(addProblemBody({ ...d, itemId: null }, s)).toMatchObject({ ok: false, field: 'line' })
    // A cost as it is written in Italy was refused, and "1.200" was stored as €1.20; "12,5" pieces are never 12 or 125.
    const euros = { ...s, currencyCode: 'EUR', exchangeRate: null }
    expect(addProblemBody({ ...d, cost: '1.234,56' }, euros)).toMatchObject({ ok: true, body: { costImpactCents: 123456 } })
    expect(addProblemBody({ ...d, cost: '1.200' }, euros)).toEqual({ ok: false, error: '1.200 can be 1200 or 1,2. Type 1200 or 1,2.', field: 'cost' })
    expect(addProblemBody({ ...d, qty: '12,5' }, s)).toMatchObject({ ok: false, field: 'qty' })
    expect(addProblemBody({ ...d, reasonCode: 'LATE_ARRIVAL', itemId: null, qty: '', cost: '' }, s)).toEqual({ ok: true, body: { reasonCode: 'LATE_ARRIVAL', description: 'Packing list says 8, the carton had 6.' } })
  })
  it('money with no rate says so', () => {
    expect(moneyPair(4615, { currencyCode: 'USD', exchangeRate: null })).toEqual({ main: '$46.15', original: '(no rate to EUR)' })
    expect(moneyPair(4250, { currencyCode: 'EUR', exchangeRate: null })).toEqual({ main: '€42.50', original: null })
  })
})

describe('Costs (I15)', () => {
  it('the form from the shipment; untouched = nothing to save', () => {
    const s = po0412()
    const d = costsDraftOf(s)
    expect(d).toMatchObject({ currency: 'USD', rate: '0.9210', extras: { shippingCostCents: '310.00', customsCostCents: '95.00', dutiesCostCents: '162.35', insuranceCostCents: '27.00' } })
    expect(d.lines.l1).toBe('46.15')
    expect(costsDirty(d, s)).toBe(false)
    expect(costsBody(d, s)).toEqual({ ok: true, body: { expectedVersion: 5 }, changed: 0 })
  })
  it('one PATCH with the version, only what changed; wrong amounts named', () => {
    const s = po0412()
    const d = costsDraftOf(s)
    d.rate = '0.93'
    d.extras.shippingCostCents = '320'
    d.lines.l2 = '45.00'
    expect(costsBody(d, s)).toEqual({ ok: true, changed: 3, body: { expectedVersion: 5, exchangeRate: 0.93, shippingCostCents: 32000, items: [{ id: 'l2', unitCostCents: 4500 }] } })
    d.extras.customsCostCents = '9,5x'
    d.rate = '0'
    const bad = costsBody(d, s)
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.errors.map((e) => e.field)).toEqual(['rate', 'customsCostCents'])
    expect(centsOf('46.15')).toBe(4615)
    expect(centsOf('')).toBeNull()
    expect(centsOf('46.155')).toBeUndefined()
    expect(centsOf('46,15')).toBe(4615)
    expect(centsOf('1.234,56')).toBe(123456)
    expect(centsOf('46.')).toBe(4600)
  })
  it('switching to EUR clears the rate', () => {
    const s = po0412()
    const d = { ...costsDraftOf(s), currency: 'EUR', rate: '' }
    const out = costsBody(d, s)
    expect(out.ok && out.body).toMatchObject({ currencyCode: 'EUR', exchangeRate: null })
  })
  it('landed cost in euros (× rate), the dollars beside', () => {
    const s = po0412()
    const d = costsDraftOf(s)
    const steps = landedSteps(d, s)!
    expect(steps.map((x) => x.label)).toEqual(['Goods (expected × unit cost)', 'Shipping', 'Customs', 'Duty', 'Insurance', 'Landed cost'])
    expect(steps[0].amount).toBe(2492.13)
    expect(steps[1].amount).toBe(285.51)
    expect(steps[5].amount).toBe(3039.53)
    expect(landedFormat(d, steps)(285.51)).toBe('€285.51 ($310.00)')
    expect(landedFormat(d, steps)(87.5)).toBe('€87.50 ($95.00)')
    expect(landedFormat(d)(87.5)).toBe('€87.50 ($95.01)')
    expect(landedSteps({ ...d, rate: '' }, s)).toBeNull()
  })
  it('the split: by value per line cost (named by SKU: the last word of a real title is "ml" or "L"), by quantity per unit', () => {
    const v = splitOf(costsDraftOf(po0412()), po0412())!
    expect(v.pct).toBe(22)
    expect(v.byValue[0]).toEqual({ name: 'GALE-JKT-BLK-S +3 more', cents: 934 })
    expect(v.byValue.map((x) => x.name)).toEqual(['GALE-JKT-BLK-S +3 more', 'XAVIA-GLV-RED-L', 'AIREON-HLM-WHT-58'])
    expect(v.perUnit).toBe(912)
    expect(v.units).toBe(60)
  })
  it('rate words (B5: the rate is TO EUR) and how stock is costed', () => {
    const s = po0412()
    s.history = [{ id: 'hc', action: 'costs', before: { exchangeRate: null }, after: { exchangeRate: 0.921 }, at: '2026-12-09T08:00:00.000Z', by: { id: 'u1', name: 'Sara' } }]
    expect(rateWords(costsDraftOf(s), s.history, NOW)).toBe('1 USD = 0.9210 EUR · set 9 Dec by Sara')
    expect(rateWords({ currency: 'USD', rate: '' }, [], NOW)).toBe('No rate yet: euros cannot be shown. 1 USD = ? EUR')
    expect(rateWords({ currency: 'USD', rate: 'x' }, [], NOW)).toBe('A rate above 0, like 0.9210.')
    expect(costingWords(costsDraftOf(s), s)).toContain('€42.50 (= $46.15 × 0.9210)')
    // The costs on top do come into the stock value, through the order: "not yet" was not true any more.
    expect([extrasWords({ purchaseOrderId: 'po1' }), extrasWords({ purchaseOrderId: null })]).toEqual([expect.stringContaining('"Use the new cost" on the Costs tab of the purchase order'), expect.stringContaining('stay outside the stock value')])
  })
})

describe('Files (I16)', () => {
  it('newest first, the link shortened, who + when; Receive photos too', () => {
    const s = po0412()
    s.items[0] = { ...s.items[0], photoUrls: ['https://res.cloudinary.com/x/blk-s.jpg'] } as WindowLine
    const rows = fileRows(s, NOW)
    expect(rows.map((r) => r.name)).toEqual(['BLK-L zip broken.jpg', 'packing-list-0412.pdf', 'DRG-INV-88119.pdf', 'GALE-JKT-BLK-S photo 1'])
    expect(rows[1]).toMatchObject({ kind: 'Packing list', shortUrl: 'https://drive.example/…/pl-0412.pdf', added: 'Sara Conti · 9 Dec' })
    expect(rows[3]).toMatchObject({ kind: 'Photo', fromReceive: true })
    expect(shortUrl('not a link')).toBe('not a link')
    expect(shortUrl('data:image/svg+xml;base64,AAAA')).toBe('Kept in Nexus (no web link)')
  })
  it('🔴 a paper that says what we pay stands in the list without an address: its name, and why it does not open', () => {
    const s = po0412()
    s.attachments = [{ ...s.attachments![0], url: null }, { ...s.attachments![0], id: 'f9', kind: 'QUOTE', filename: null, url: null }, s.attachments![2]]
    const rows = fileRows(s, NOW)
    expect(rows.map((r) => [r.name, r.url, r.held])).toEqual([
      ['packing-list-0412.pdf', 'https://drive.example/isr2/pl-0412.pdf', null],
      ['Other', null, 'This file can show what we pay. You may not see that.'],
      ['DRG-INV-88119.pdf', null, 'You may not see what we pay.'],
    ])
  })
  it('🔴 what cannot be taken off says why: a photo from Receive, and a paper that says what we pay for who may not see that; their own they can', () => {
    const s = po0412()
    s.items[0] = { ...s.items[0], photoUrls: ['https://photos.example/blk-s.jpg'] } as WindowLine
    s.attachments = [{ ...s.attachments![0], url: null, uploadedBy: 'u-sara' }, { ...s.attachments![0], id: 'f8', url: null, uploadedBy: 'u-me' }, s.attachments![2]]
    expect(Object.fromEntries(fileRows(s, NOW, 'u-me').map((r) => [r.id, r.removeHeld]))).toEqual({
      f1: 'This file can show what we pay. You may not see that, so you cannot remove it.', f8: null, f2: null, 'l1:photo:0': 'This photo was taken at Receive. It stays with its line.',
    })
    expect(removePath('s/1', 'f 2')).toBe('/fulfillment/inbound/s%2F1/attachments/f%202')
  })
  it('a file from the computer goes with the kind that is chosen, and the drop zone says so', () => {
    expect(uploadPath('s1', 'PACKING')).toBe('/fulfillment/inbound/s1/attachments/upload?kind=PACKING')
    expect(dropHint('PACKING')).toBe('Any file up to 20 MB. It is added as: Packing list. Everybody here can open it.')
    // Invoices and customs papers say what we pay; who adds a customs paper keeps it open, an invoice not.
    expect(dropHint('CUSTOMS', true)).toContain('Only people who see what we pay can open it.')
    expect(dropHint('CUSTOMS', false)).toContain('Only people who see what we pay can open it, and you.')
    expect(dropHint('INVOICE', false)).toContain('Only people who see what we pay can open it, so not you.')
  })
  it('the form of a person who may not see what we pay starts with a packing list: an invoice would close itself for them', () => {
    expect([emptyFile(true).kind, emptyFile(false).kind]).toEqual(['INVOICE', 'PACKING'])
    expect(emptyFile(false)).toEqual({ ...EMPTY_FILE, kind: 'PACKING' })
  })
  it('Add link: kind + https link, the name optional; no person in the body', () => {
    expect(addFileBody({ kind: 'CUSTOMS', name: ' T1 customs 0412 ', url: 'https://drive.example/t1.pdf' })).toEqual({ ok: true, body: { kind: 'CUSTOMS', url: 'https://drive.example/t1.pdf', filename: 'T1 customs 0412' } })
    expect(addFileBody(EMPTY_FILE)).toMatchObject({ ok: false, field: 'url' })
    expect(addFileBody({ kind: 'OTHER', name: '', url: 'ftp://x.y/z' })).toMatchObject({ ok: false })
  })
})

describe('History (I17)', () => {
  it('newest first, receipts merged in, each row in words; unknown actions left out', () => {
    const rows = historyRows(po0412(), 'all', NOW)
    expect(rows.map((r) => r.title)).toEqual([
      'Luca Bianchi received 6 × GALE-JKT-BLK-XL (good)',
      'Status Arrived → Part received',
      'Sara changed ETA 3 Dec → 5 Dec',
      'Sara changed expected qty GALE-JKT-BLK-XL 10 → 8',
      'Expected from PO-2026-0412 · status Submitted',
    ])
    expect(rows[0]).toMatchObject({ sub: 'Receipts tab · movement SM-88190', when: 'Today 10:41', group: 'receipts' })
    expect(rows[1].sub).toBe('automatic, first receipt')
  })
  it('filters: Status · Edits · Receipts', () => {
    const s = po0412()
    expect(historyRows(s, 'status', NOW)).toHaveLength(2)
    expect(historyRows(s, 'edits', NOW).map((r) => r.sub)).toEqual(['Details', 'Expected quantity'])
    expect(historyRows(s, 'receipts', NOW)).toHaveLength(1)
    expect(historyFilter('edits')).toBe('edits')
    expect(historyFilter('x')).toBe('all')
  })
  it('🔴 what Quality check decided stands between the receipts: who, how many, from where and why', () => {
    const s = po0412()
    s.qcDecisions = [
      { id: 'q2', sku: 'GALE-JKT-BLK-L', action: 'scrapped', from: 'FAILED', quantity: 1, reason: 'Left sleeve seam open', at: '2026-12-10T11:00:00.000Z', by: 'u1', byName: 'Sara Conti' },
      { id: 'q1', sku: 'GALE-JKT-BLK-L', action: 'passed', from: 'HELD', quantity: 3, reason: null, at: '2026-12-10T10:00:00.000Z', by: null, byName: null },
    ]
    expect(historyRows(s, 'qc', NOW)).toMatchObject([
      { title: 'Sara Conti scrapped 1 × GALE-JKT-BLK-L', sub: 'Quality check · had failed · Left sleeve seam open', kind: 'scrapped' },
      { title: 'Someone passed 3 × GALE-JKT-BLK-L into stock', sub: 'Quality check · was on hold', kind: 'passed' },
    ])
    expect(historyRows(s, 'all', NOW).map((r) => r.group).slice(0, 4)).toEqual(['receipts', 'qc', 'qc', 'status'])
  })
  it('a file that was taken off: who and which one', () => {
    const s = po0412()
    s.items = []
    s.history = [{ id: 'x', action: 'file-removed', before: { kind: 'PACKING', filename: 'wrong.pdf' }, at: '2026-12-13T10:00:00.000Z', by: { id: 'u', name: 'Sara' } }]
    expect(historyRows(s, 'edits', NOW)).toMatchObject([{ title: 'Sara removed the file wrong.pdf', sub: 'Files · Packing list', kind: 'trash' }])
  })
  it('cost edits and late flags in words', () => {
    const s = po0412()
    s.history = [
      { id: 'a', action: 'costs', before: { exchangeRate: 0.921, shippingCostCents: 31000 }, after: { exchangeRate: 0.93, shippingCostCents: 32000, lines: [{}] }, at: '2026-12-13T10:00:00.000Z', by: { id: 'u', name: 'Sara' } },
      { id: 'b', action: 'late-flag', before: {}, after: { daysLate: 2 }, at: '2026-12-12T10:00:00.000Z', by: null },
    ]
    s.items = []
    const rows = historyRows(s, 'all', NOW)
    expect(rows[0].title).toBe('Sara changed Rate to EUR 0.9210 → 0.9300 · Shipping $310.00 → $320.00 · 1 line cost')
    expect(rows[1].title).toBe('Flagged late: 2 d after the ETA')
  })
})

describe('who did it', () => {
  it('a session user id reads You (me) or A Nexus user; a typed name stays', () => {
    expect(actorWords('smoke_f7254710-f152-4c11-833b-b62d440655bc', 'smoke_f7254710-f152-4c11-833b-b62d440655bc')).toBe('You')
    expect(actorWords('smoke_f7254710-f152-4c11-833b-b62d440655bc', 'other')).toBe('A Nexus user')
    expect(actorWords('Sara Conti')).toBe('Sara Conti')
    expect(actorWords(null)).toBe('Not recorded')
    // The server sends the name beside the id: the name is what a person reads.
    expect(actorWords('smoke_f7254710-f152-4c11-833b-b62d440655bc', 'other', 'Sara Conti')).toBe('Sara Conti')
  })
})

describe('Old FBA (I18)', () => {
  const fba = (): WindowShipment => ({
    id: 'fba', type: 'FBA', status: 'CLOSED', reference: 'FBA15JX02', version: 1, currencyCode: 'EUR', exchangeRate: null,
    createdAt: '2026-09-20T08:00:00.000Z', updatedAt: '2026-10-02T08:00:00.000Z', expectedAt: null, arrivedAt: '2026-09-28T10:00:00.000Z', closedAt: '2026-10-02T08:00:00.000Z',
    warehouse: { code: 'IT-MAIN', name: 'Main' }, items: [line('f1', 'GALE-JKT-BLK-M', 48, 48, 4250)],
  })
  it('read only: lines Sent / Amazon received, every step done, no quality check', () => {
    expect(isOldFba(fba())).toBe(true)
    expect(oldFbaSubtitle(fba())).toBe('IT-MAIN → Amazon · 1 line · 48 units')
    expect(oldFbaLines(fba())).toEqual([{ id: 'f1', sent: 48, received: 48 }])
    const m = oldFbaMilestones(fba(), NOW)
    expect(m.every((x) => x.state === 'done')).toBe(true)
    expect(m.map((x) => x.note)).toEqual(['Created 20 Sep', 'Not marked', 'Amazon checked in 28 Sep', 'Not used for FBA', 'Closed 2 Oct'])
  })
})
