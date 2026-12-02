import { describe, expect, it } from 'vitest'
import { PORTAL_ASK_HELD, PORTAL_ASK_MAX, PORTAL_ASK_WORDS, PORTAL_ASKS_SHOWN, portalAskHeld, portalAskStateOf } from './portal-asks'

/** owr-s4-34 (full list row 12; the Owner's 3A of 2026-12-02; prototype prod.js:133-138) — the customer's own change asks, pure. */
describe('owr-s4-34 — the customer\'s change asks', () => {
  it('a change request\'s status in the design\'s words: Open (open, in review), Done (accepted, done), Closed (rejected)', () => {
    expect(portalAskStateOf('OPEN')).toBe('OPEN')
    expect(portalAskStateOf('IN_REVIEW')).toBe('OPEN')
    expect(portalAskStateOf('ACCEPTED')).toBe('DONE')
    expect(portalAskStateOf('DONE')).toBe('DONE')
    expect(portalAskStateOf('REJECTED')).toBe('CLOSED')
  })

  it('who may ask: only on the customer\'s OWN design (3A, first), never in a preview, with the right to ask', () => {
    expect(portalAskHeld({ ownDesign: true, mayAsk: true, preview: false })).toBeNull()
    expect(portalAskHeld({ ownDesign: false, mayAsk: true, preview: false })).toBe('NOT_OWN')
    expect(portalAskHeld({ ownDesign: false, mayAsk: false, preview: true })).toBe('NOT_OWN')
    expect(portalAskHeld({ ownDesign: true, mayAsk: true, preview: true })).toBe('PREVIEW')
    expect(portalAskHeld({ ownDesign: true, mayAsk: false, preview: false })).toBe('NO_RIGHT')
  })

  it('the limits and the refusals in the customer\'s words, en + it (voi)', () => {
    expect(PORTAL_ASK_MAX).toBe(200)
    expect(PORTAL_ASKS_SHOWN).toBe(50)
    for (const held of PORTAL_ASK_HELD) {
      expect(PORTAL_ASK_WORDS[held].en, held).toMatch(/\S/)
      expect(PORTAL_ASK_WORDS[held].it, held).toMatch(/\S/)
    }
    expect(PORTAL_ASK_WORDS.NOT_OWN.en).toBe('A change is asked only on your own designs.')
    expect(PORTAL_ASK_WORDS.NOT_OWN.it).toContain('vostri')
  })
})
