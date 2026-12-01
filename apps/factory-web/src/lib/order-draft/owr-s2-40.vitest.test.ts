import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s2-40 — BASE's S2 window lines (LF2/shared-asks.md 2026-12-01 09:36, after #2478 owr-b-35; build/notes/owr-b-35-a.md "NAMED for S2"
 * 4–6): the M-40 ask cards' words, the M-2 Confirm window's two days and the S2-5 New order window's head fields at the design's sizes.
 * The design draws these two windows' fields at 40 px (prototype q-office.css:117-118, q-portal.css:24 — loaded after v2.css:1359's
 * 38 px, the same weight: the later rule wins), a phone 44 in the Confirm window. Tests written; run at the end.
 */

const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-40 M-40 the ask cards (prototype v2.css:856-857, base.css:58)', () => {
  const claim = css('../order-claim/claim-window.css')
  it('the card\'s words on the body\'s 1.45 line; its small line 12.5 px in the second text colour', () => {
    expect(claim).toContain('.fw-pord-choice-t { display: grid; gap: 1px; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; line-height: 1.45; }')
    expect(claim).toContain('.fw-pord-choice-t > span { font-size: var(--nds-font-size-sm-plus); color: var(--nds-text-2); }')
    // owr-s2-36's bold title stays
    expect(claim).toContain('.fw-pord-choice-t > b { font-weight: var(--nds-font-weight-bold); color: var(--nds-text); }')
  })
})

describe('owr-s2-40 M-2 the Confirm window\'s two days (prototype q-office.css:117-118)', () => {
  const draft = css('../../areas/sales/orders/draft/view/office-draft.css')
  it('"The customer wants it for": 40 px, its line, an 8 px corner, 14 px bold words on the sunken ground', () => {
    expect(draft).toContain('.fw-od-cfwanted { display: flex; align-items: center; min-height: 40px; padding: 0 var(--nds-space-12); border: 1px solid var(--nds-border-subtle); border-radius: var(--nds-radius-lg); background: var(--nds-surface-sunken); color: var(--nds-text); font-size: var(--nds-font-size-md-minus); font-weight: var(--nds-font-weight-bold); }')
  })
  it('"Promised": 40 px; both 44 on a phone', () => {
    expect(draft).toContain('.fw-od-fields.fw-od-two .nds-field-w > .nds-field:not(.sm, .xs) { min-height: 40px; }')
    expect(draft).toContain('@media (max-width: 719px) { .fw-od-cfwanted, .fw-od-fields.fw-od-two .nds-field-w > .nds-field:not(.sm, .xs) { min-height: 44px; } }')
  })
})

describe('owr-s2-40 S2-5 the New order window\'s head fields (prototype q-portal.css:24)', () => {
  const head = css('./order-draft.css')
  it('Subject, Wanted for, Your reference and For your customer: 40 px at every width', () => {
    const rule = head.slice(head.indexOf('.fw-odw-top .nds-field-w > .nds-field:not(.sm, .xs),'))
    expect(rule.slice(0, rule.indexOf('}') + 1)).toBe(
      [
        '.fw-odw-top .nds-field-w > .nds-field:not(.sm, .xs),',
        '.fw-odw-top .nds-field-w > .nds-field-row > .nds-field:not(.sm, .xs),',
        '.fw-odw-top .nds-field-w > .nds-select:not(.sm, .xs) > select,',
        '.fw-odw-top .nds-field-w > .nds-datefield > .nds-listbox-btn,',
        '.fw-odw-top .fw-odw-shipto .nds-select:not(.sm, .xs) > select { min-height: 40px; }',
      ].join('\n'),
    )
  })
})
