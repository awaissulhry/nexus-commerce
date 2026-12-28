/**
 * Outbound › Shipping rules — server markup of the editor and the test (boards O30bRuleEditor, O30cRuleTest). Node, no
 * DOM: the modal's portal is drawn in place. Real clicks are in smoke/outbound/shipping-rules.spec.ts.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@/design-system/components/useHydrated', () => ({ useHydrated: () => true }))

// The modal reads `document` while it draws (pattern of _ui/countConfirm.vitest.test.ts).
const saved: Record<string, unknown> = {}
beforeAll(() => {
  for (const k of ['document', 'getComputedStyle']) saved[k] = (globalThis as Record<string, unknown>)[k]
  ;(globalThis as Record<string, unknown>).document = { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [] }
  ;(globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => '' })
})
afterAll(() => { for (const [k, v] of Object.entries(saved)) (globalThis as Record<string, unknown>)[k] = v })

const { RuleEditor } = await import('./RuleEditor')
const { RuleTest } = await import('./RuleTest')
const { RerunRows } = await import('./RerunModal')

const RULE = {
  id: 'r5', name: 'Helmets insured', description: 'Carbon helmets go insured', priority: 50, isActive: true,
  conditions: { weightGramsMin: 500, hasHazmat: true }, actions: { requireInsurance: true, insuranceCents: 45000 }, triggerCount: 0, lastFiredAt: null,
}
const TAGS = [{ id: 't1', name: 'Gift' }, { id: 't2', name: 'VIP' }]
const editor = (rule: (Omit<typeof RULE, 'conditions' | 'actions'> & { conditions: object; actions: object }) | null, tags = TAGS) =>
  renderToStaticMarkup(createElement(RuleEditor, { rule, rules: [], tags, onClose: () => {}, onSaved: () => {}, onReload: () => {} }))

describe('the editor', () => {
  it('Edit rule: the board title and subtitle, the stored values in their fields', () => {
    const out = editor(RULE)
    expect(out).toContain('Edit rule')
    expect(out).toContain('Changes count for the next shipments created')
    expect(out).toContain('value="Helmets insured"')
    expect(out).toContain('value="500"')
    expect(out).toContain('value="450"')
    expect(out).toContain('Save rule')
  })

  it('New rule: added at the bottom; the When / Then sections in the board words', () => {
    const out = editor(null)
    expect(out).toContain('New rule')
    expect(out).toContain('Added at the bottom of the list')
    for (const w of ['When the order has', 'Leave a field empty to match every order. All filled fields must match.', 'Then', 'Manual orders', 'Hold the shipment for review (a person releases it)']) {
      expect(out).toContain(w)
    }
  })

  it('weight and hazmat are live: no "not checked yet" warning', () => {
    const out = editor(RULE)
    expect(out).not.toMatch(/not checked yet|never matches/i)
    expect(out).toContain('Has hazmat')
  })

  it('order tag: the tags of the business to pick from, the picked ones by name; held only when there is none', () => {
    const picker = (out: string) => out.match(/<button[^>]*id="sr-tags"[\s\S]*?<\/button>/)![0]
    expect(picker(editor(null))).toContain('Any order')
    expect(picker(editor({ ...RULE, conditions: { orderTags: ['t2', 't-gone'] } }))).toContain('VIP, a deleted tag')
    expect(picker(editor(null, []))).toContain('aria-disabled="true"')
    expect(editor(null)).not.toContain('Coming later')
  })

  it('label extras: where each goes and that they can cost more; a rule from before only saves them until a person ticks', () => {
    const tick = (out: string) => out.match(/<label[^>]*>(?:(?!<\/label>)[\s\S])*Use these for the next shipments/)![0]
    const old = editor({ ...RULE, triggerCount: 14 } as never)
    expect(old).toContain('They can cost more: the price you see before you buy a label includes them.')
    expect(tick(old)).not.toContain('checked=""')
    expect(old).toContain('Only saved: no shipment gets them.')
    const used = editor({ ...RULE, triggerCount: 14, actions: { ...RULE.actions, useExtras: true } } as never)
    expect(tick(used)).toContain('checked=""')
    expect(used).toContain('This rule matched 14 shipments so far. Each new one gets what stands here.')
    expect(tick(editor(null)), 'a new rule').toContain('checked=""')
  })
})

describe('re-run on open shipments: the list', () => {
  const place = { carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null, warehouse: { id: 'w1', code: 'IT-N' }, extras: null }
  const row = { shipmentId: 's1', version: 3, orderId: 'o1', orderRef: 'TEST-1', channel: 'EBAY', marketplace: 'IT', status: 'PICKED', from: place, to: { ...place, serviceCode: 'Test GLS' }, rule: 'GLS for eBay', warehouseWhy: null }
  it('each with from, to and why; one that waits for a person says why and has no tick', () => {
    const out = renderToStaticMarkup(createElement(RerunRows, { rows: [row, { ...row, shipmentId: 's2', orderRef: 'TEST-2', askFirst: 'The buyer wants size 43, not 42' }], ticked: new Set(['s1']), onTick: () => {}, held: false }))
    const text = out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toContain('1 of 2 ticked')
    expect(text).toContain('Sendcloud, the cheapest service → becomes Sendcloud · Test GLS Rule “GLS for eBay”')
    expect(text).toContain('The buyer wants size 43, not 42')
    expect(out.match(/checked=""/g)).toHaveLength(1)
  })
})

describe('the test', () => {
  it('the board title; nothing ran yet; Run the test held until the orders are read', () => {
    const out = renderToStaticMarkup(createElement(RuleTest, { tags: [], onClose: () => {} }))
    expect(out).toContain('Test the rules with an order')
    expect(out).toContain('The same check that runs when a shipment is created')
    expect(out).toContain('Pick an order and run the test. Nothing is saved and no shipment is made.')
    expect(out).toContain('Orders we ship ourselves')
    expect(out).toContain('aria-description="The orders are not read yet."')
    expect(out).toContain('Done')
  })
})
