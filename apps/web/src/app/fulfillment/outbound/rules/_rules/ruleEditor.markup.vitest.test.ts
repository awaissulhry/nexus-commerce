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
const { TAG_HELD } = await import('./ruleForm')

const RULE = {
  id: 'r5', name: 'Helmets insured', description: 'Carbon helmets go insured', priority: 50, isActive: true,
  conditions: { weightGramsMin: 500, hasHazmat: true }, actions: { requireInsurance: true, insuranceCents: 45000 }, triggerCount: 0, lastFiredAt: null,
}
const editor = (rule: typeof RULE | null) =>
  renderToStaticMarkup(createElement(RuleEditor, { rule, rules: [], onClose: () => {}, onSaved: () => {}, onReload: () => {} }))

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

  it('order tag: Coming later, held with its reason (never plain disabled)', () => {
    const out = editor(null)
    const tag = out.match(/<input[^>]*id="sr-tag"[^>]*>/)![0]
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).toContain(`aria-description="${TAG_HELD}"`)
    expect(tag).toContain('placeholder="Coming later"')
    expect(tag).not.toMatch(/\sdisabled=""/)
    expect(out).toContain('Not passed to rules yet')
  })

  it('label extras carry "Saved, not applied yet" and say why', () => {
    const out = editor(RULE)
    expect(out).toContain('Label extras')
    expect(out).toContain('Saved, not applied yet')
    expect(out).toContain('adding them changes the label price, so the Owner decides first')
  })
})

describe('the test', () => {
  it('the board title; nothing ran yet; Run the test held until the orders are read', () => {
    const out = renderToStaticMarkup(createElement(RuleTest, { onClose: () => {} }))
    expect(out).toContain('Test the rules with an order')
    expect(out).toContain('The same check that runs when a shipment is created')
    expect(out).toContain('Pick an order and run the test. Nothing is saved and no shipment is made.')
    expect(out).toContain('Orders we ship ourselves')
    expect(out).toContain('aria-description="The orders are not read yet."')
    expect(out).toContain('Done')
  })
})
