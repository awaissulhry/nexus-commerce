import { describe, expect, it } from 'vitest'
import { aiLines, oneResult, scorecardView } from './buyingModel'

describe('the scorecard drawer', () => {
  it('reads the answer of the server (it read other names, and the page crashed)', () => {
    const view = scorecardView({
      supplierId: 's1', supplierName: 'Test factory', windowDays: 365, leadTime: { stated: 30, observedAvgDays: 33.4, observedMedianDays: 32, observedMaxDays: 41, sampleCount: 4 },
      onTime: { arrivedCount: 4, onTimeCount: 3, percent: 75 }, defectRate: { percent: null }, openPOs: 2, spend: { totalCents: 100, currencyCode: 'USD', byCurrency: [{ currencyCode: 'USD', totalCents: 100, poCount: 1 }, { currencyCode: 'EUR', totalCents: 50, poCount: 1 }] },
    })
    expect(view).toEqual({ id: 's1', name: 'Test factory', windowDays: 365, leadTime: { avg: 33.4, median: 32, max: 41, samples: 4 }, onTimePercent: 75, defectPercent: null, openOrders: 2, spend: [{ currencyCode: 'USD', cents: 100 }, { currencyCode: 'EUR', cents: 50 }] })
  })
  it('an answer without its parts is "not known", not a crash', () => {
    expect(scorecardView({})).toMatchObject({ name: 'Supplier', onTimePercent: null, leadTime: { avg: null, samples: 0 }, openOrders: 0 })
    expect(() => scorecardView(null)).not.toThrow()
  })
})

describe('the lines the AI wrote', () => {
  it('every field a line needs is text, so Create can read it', () => {
    expect(aiLines([{ sku: ' A-1 ', quantityOrdered: 5, unitCostCents: 1250, note: null }, { sku: 'B', quantityOrdered: 1, unitCostCents: 0, note: 'red' }])).toEqual([
      { sku: 'A-1', quantityOrdered: '5', unitCostCents: '12.50', note: '', noteEditing: false }, { sku: 'B', quantityOrdered: '1', unitCostCents: '', note: 'red', noteEditing: true },
    ])
    expect(aiLines(undefined)).toEqual([])
  })
})

describe('one press on the row', () => {
  const base = { poId: 'p', poNumber: 'PO-1', fromStatus: 'APPROVED', toStatus: 'SUBMITTED' }
  it('says that no mail went out, why, and gives the link', () => {
    expect(oneResult('send', { ...base, supplierEmail: { ackUrl: 'https://x.test/a', emailDelivery: { sent: false, error: 'No address' } } }).succeeded[0]).toMatchObject({ ackUrl: 'https://x.test/a', mail: 'No address' })
    expect(oneResult('send', { ...base, supplierEmail: { ackUrl: 'https://x.test/a', emailDelivery: { sent: true } } }).succeeded[0].mail).toBe('Mailed to the supplier')
  })
  it('another step has no mail to speak of', () => { expect(oneResult('approve', base).succeeded[0].mail).toBeUndefined() })
})
