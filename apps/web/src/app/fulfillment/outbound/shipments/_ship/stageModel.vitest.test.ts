import { describe, expect, it } from 'vitest'
import { costView, problemView, reasonApi, reasonSegments, reasonSummary, stageSteps, stageWords, uploadPillTone } from './stageModel'
import type { ShipRow } from './shipmentsModel'

/** Outbound › Shipments, visual pass (P1 §3.5, boards O18–O21): the row's stage line, Problem, cost and reason bar. */
const NOW = new Date('2026-12-09T12:00:00Z')
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString()
const row = (over: Partial<ShipRow> = {}): ShipRow => ({ id: 's1', status: 'PACKED', carrierCode: 'SENDCLOUD', createdAt: at(30), items: [], ...over }) as ShipRow
const shape = (steps: ReturnType<typeof stageSteps>) => steps.map((s) => (s.current ? 'C' : s.state === 'done' ? 'D' : 'T')).join('')

describe('stageSteps', () => {
  it('each status reaches its step; the next one is current with how long it waits', () => {
    expect(shape(stageSteps(row({ status: 'DRAFT' }), NOW))).toBe('DCTTTT')
    const packed = stageSteps(row({ status: 'PACKED', packedAt: at(3) }), NOW)
    expect(shape(packed)).toBe('DDCTTT')
    expect(packed[2]).toMatchObject({ label: 'Label', since: '3 h' })
    expect(shape(stageSteps(row({ status: 'LABEL_PRINTED', labelPrintedAt: at(2) }), NOW))).toBe('DDDCTT')
    expect(shape(stageSteps(row({ status: 'SHIPPED', shippedAt: at(1) }), NOW))).toBe('DDDDCT')
    expect(shape(stageSteps(row({ status: 'IN_TRANSIT', shippedAt: at(30), lastTrackingAt: at(20) }), NOW))).toBe('DDDDDC')
  })
  it('stalled: past 48 h since the label with no pickup, past 72 h since shipped with no scan; the limit itself is not late', () => {
    expect(stageSteps(row({ status: 'LABEL_PRINTED', labelPrintedAt: at(51) }), NOW)[3].late).toBe('Late: 51 h')
    expect(stageSteps(row({ status: 'LABEL_PRINTED', labelPrintedAt: at(48) }), NOW)[3].late).toBeFalsy()
    expect(stageSteps(row({ status: 'SHIPPED', shippedAt: at(76) }), NOW)[4].late).toBe('Late: 76 h')
    expect(stageSteps(row({ status: 'SHIPPED', shippedAt: at(70) }), NOW)[4].late).toBeFalsy()
  })
  it('returned: the Delivered step is late with "Returned to sender"', () => {
    const s = stageSteps(row({ status: 'RETURNED', lastTrackingAt: at(5) }), NOW)
    expect(s[5]).toMatchObject({ current: true, late: 'Returned to sender' })
  })
  it('delivered: every dot done, the last step carries shipped → delivered in days', () => {
    const s = stageSteps(row({ status: 'DELIVERED', shippedAt: at(72), deliveredAt: at(24) }), NOW)
    expect(s.every((x) => x.state === 'done' && !x.current)).toBe(true)
    expect(s[5].since).toBe('2 days')
    expect(stageWords(s)).toBe('Delivered · 2 days')
  })
  it('the phone line: "Step 3 of 6 · label 3 h"', () => {
    expect(stageWords(stageSteps(row({ status: 'PACKED', packedAt: at(3) }), NOW))).toBe('Step 3 of 6 · label 3 h')
  })
})

describe('problemView', () => {
  it('the two timed reasons carry the age bar from the right start; the others none', () => {
    const p = problemView(row({ status: 'LABEL_PRINTED', labelPrintedAt: at(51), exceptionReason: 'NO_PICKUP_48H' }), NOW, { text: 'No pickup for 51 h', sub: 'Label bought, not shipped' })
    expect(p).toMatchObject({ text: 'No pickup', tone: 'warning', title: 'No pickup for 51 h · Label bought, not shipped', age: { hours: 51, limit: 48, title: 'No pickup for 51 h (limit 48 h)' } })
    expect(problemView(row({ status: 'SHIPPED', shippedAt: at(80), exceptionReason: 'NO_SCAN_72H' }), NOW, { text: 'x', sub: '' }).age?.limit).toBe(72)
    const ret = problemView(row({ status: 'RETURNED', exceptionReason: 'RETURNED_TO_SENDER' }), NOW, { text: 'Returned to sender', sub: 'Carrier sent it back' })
    expect(ret).toMatchObject({ text: 'Returned to sender', tone: 'danger', age: null, uploadId: null })
    const up = problemView(row({ status: 'IN_TRANSIT', exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'u1', status: 'FAILED' } }), NOW, { text: 'Tracking upload failed', sub: 'refused' })
    expect(up).toMatchObject({ text: 'Upload failed', tone: 'danger', uploadId: 'u1' })
  })
})

describe('cost, upload tone, reasons', () => {
  it('costView: est. when estimated; none is "—" with its title; 0 is no cost', () => {
    expect(costView({ costCents: 985, currencyCode: 'EUR', costSource: 'SENDCLOUD_ESTIMATE' })).toMatchObject({ est: true })
    expect(costView({ costCents: 592, currencyCode: 'EUR', costSource: 'CARRIER' })).toMatchObject({ est: false, title: 'From the carrier' })
    expect(costView({ costCents: 0 })).toEqual({ money: '—', est: false, title: 'No cost stored' })
  })
  it('uploadPillTone', () => {
    expect(['Sent', 'Waiting', 'Not sent', 'Failed', 'On ship'].map(uploadPillTone)).toEqual(['info', 'warning', 'warning', 'danger', 'neutral'])
  })
  it('reason parts: the board\'s five, a carrier exception only when there is one; Σ = the split', () => {
    expect(reasonSegments(null)).toBeNull()
    const five = reasonSegments({ UPLOAD_FAILED: 1 })!
    expect(five.map((p) => [p.label, p.value])).toEqual([['No pickup', 0], ['No carrier scan', 0], ['Upload failed', 1], ['Returned', 0], ['Attempted', 0]])
    const six = reasonSegments({ RETURNED: 1, RETURNED_TO_SENDER: 2, EXCEPTION: 1 })!
    expect(six.find((p) => p.id === 'returned')?.value).toBe(3)
    expect(six.find((p) => p.id === 'carrier')?.value).toBe(1)
    expect(reasonApi('returned')).toBe('RETURNED,RETURNED_TO_SENDER')
    expect(reasonSummary(1)).toBe('1 parcel · no pickup after 48 h, no scan after 72 h')
  })
})
