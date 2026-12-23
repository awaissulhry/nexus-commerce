import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { waitsToGo } from './sent-on'

/** A basket whose Done, or whose move, still waits on this phone: the page says so, also to who comes back to it, and offers nothing to press again. */
const basket = { id: 'bundle-1', code: 'BN-5P-00003V-R', operationId: 'op-sew' }
const item = (kind: 'production.scan.report' | 'production.baskets.move' | 'production.scan.start', payload: Record<string, unknown>, state: 'waiting' | 'recorded' | 'refused' = 'waiting') => ({ kind, payload, state, refusal: null }) as const

describe('what this phone still has to send of a basket', () => {
  it('its Done at the step the page shows, or its move to another step', () => {
    expect(waitsToGo([item('production.scan.report', { code: basket.code, workOrderOperationId: 'op-sew' })], basket)).toBe(true)
    expect(waitsToGo([item('production.baskets.move', { bundleIds: ['bundle-0', 'bundle-1'], toOperationId: 'op-qc' })], basket)).toBe(true)
  })

  it('nothing of another basket, of another step, or that the office answered; a Start sends nothing on', () => {
    for (const other of [
      item('production.scan.report', { code: 'BN-7K-000123-M', workOrderOperationId: 'op-sew' }),
      item('production.scan.report', { code: basket.code, workOrderOperationId: 'op-cut' }),
      item('production.scan.report', { code: basket.code, workOrderOperationId: 'op-sew' }, 'recorded'),
      item('production.scan.report', { code: basket.code, workOrderOperationId: 'op-sew' }, 'refused'),
      item('production.baskets.move', { bundleIds: ['bundle-0'], toOperationId: 'op-qc' }),
      item('production.baskets.move', { bundleIds: ['bundle-1'], toOperationId: 'op-sew' }),
      item('production.scan.start', { code: basket.code }),
    ])
      expect(waitsToGo([other], basket), JSON.stringify(other)).toBe(false)
    expect(waitsToGo([{ ...item('production.scan.report', { code: basket.code, workOrderOperationId: 'op-sew' }), refusal: { id: null, code: 'X', message: '', fix: '', final: true } }], basket)).toBe(false)
  })

  it('the page asks the queue for it, reads again once it went, and waits for an open window before it goes to the start page', () => {
    const page = readFileSync(new URL('./BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('waitsToGo(queueSnapshot.items,')
    expect(page).toMatch(/if \(!waits && sentOn === null\) void read\(scanned, true\)/)
    expect(page).toMatch(/still = watchTopWindow\(document, \(top\) => \{\s*if \(top !== null \|\| !here\) return\s*here = false\s*goHomeNow\.current\(\)/)
  })
})
