/** 🔴 "Schedule all 41" asked nothing, counted sizes, and said "Scheduled" for empty drafts that could never be sent. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lineReason, planLines, plannedWords, planTitle, type EbayPlan, type EbayPlanLine } from './gapPlan'

const line = (sku: string, more: Partial<EbayPlanLine> = {}): EbayPlanLine => ({ id: sku, sku, name: sku, sizes: 0, wizardId: 'draft', missing: [], planned: false, ...more })
const plan = (ready: EbayPlanLine[], notReady: EbayPlanLine[], sendingOn = true): EbayPlan => ({ marketplace: 'IT', ready, notReady, sendingOn })

describe('the question', () => {
  it('🔴 counts products, not sizes, and says what is missing', () => {
    const p = plan([line('a', { sizes: 12 })], [line('b', { sizes: 28, missing: ['a price', 'an eBay category'] })])
    expect(planTitle(p, 'Italy')).toBe('Plan 1 product on eBay Italy?')
    expect(planLines(p)).toEqual(['A product counts once. Its sizes (40) go with it.', '1 product cannot be sent, because the eBay draft is not complete. Nexus does not plan it. Publish from the product studio instead.'])
    expect(lineReason(p.notReady[0])).toBe('The eBay draft has no price, no eBay category')
    expect(lineReason(line('d', { wizardId: null, missing: ['a title'] }))).toMatch(/^No eBay draft yet/)
    expect(lineReason(line('c', { planned: true }))).toBe('Planned already')
  })
  it('says so when nothing can be planned, and when planned sending is off', () => {
    expect(planTitle(plan([], [line('a'), line('b')]), 'Italy')).toBe('None of these 2 products can be planned')
    expect(planLines(plan([line('a')], [], false)).join(' ')).toContain('switched off')
  })
  it('🔴 the page asks for the plan first and sends only the products it showed', () => {
    const page = readFileSync(join(__dirname, 'EbayGapsClient.tsx'), 'utf8')
    expect(page).toContain('/api/ebay/phase3/plan')
    expect(page).not.toMatch(/scheduleAll/)
    expect(page).toContain('plan.ready.map')
  })
  it('says the true number afterwards', () => {
    expect(plannedWords({ totalScheduled: 0, dailyLimit: 50, startDate: '', endDate: '' })).toBe('Nothing was planned.')
    expect(plannedWords({ totalScheduled: 2, dailyLimit: 50, startDate: '2027-01-10T09:00:00Z', endDate: '2027-01-10T09:05:00Z', refused: [1] })).toBe('Planned 2 products, 50 a day at most, from 10 Jan 2027 to 10 Jan 2027. 1 product not planned.')
  })
})
