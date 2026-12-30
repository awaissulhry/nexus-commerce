import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../flow-words'

/**
 * owr-s2-16 step 7 — look round 2 (LF2/look/S2.md M-48) on the office order's Changes › Waiting, as the design (prototype rec.js
 * waitingGroups / changesTab): "1 is your turn." in bold words, the head's door to Production (no "As of"), each group's head in capitals
 * with its count chip, each row one soft box (its words, "your turn" in blue on our row, ONE door). Written; run by the lead rule.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const section = read('./view/WaitingSection.tsx')
const css = read('./view/changes.css')

describe('Waiting as the design (M-48)', () => {
  it('the answer says "1 is your turn." in bold words on the real page (the chip stays for a design case)', () => {
    // owr-s2-waits2 (pin moved; look L-6, P rec.js:590): on the real page "… · <b>1 is your turn</b>." — the chip stays for a design case.
    expect(section).toContain("<b>{t('changesTab.waiting.mine', { count: mine })}</b>")
    expect(section).toContain("<Tag tone=\"warning\">{t('changesTab.waiting.mine', { count: mine })}</Tag>")
  })
  it('the head: Production (its door, at the hold or date pointer) instead of "As of"; no foot pointer on the real page', () => {
    expect(section).toContain('more={model.flow ? productionDoor : stamp}')
    expect(section).toContain("<Factory size={14} aria-hidden /> {f('owr.waiting.production')}")
    expect(section).toContain('{model.flow ? null : pointerLink}')
  })
  it('the groups: capitals + count chip; rows one soft box, the detail lines out, our row blue with "your turn"', () => {
    for (const key of ['owr.waiting.onUs', 'owr.waiting.onCustomer', 'owr.waiting.still']) expect(section).toContain(`f('${key}'`)
    expect(section).toContain('<SectionCount count={count} />')
    expect(section).toContain("className={item.mine && !quiet && model.flow ? 'fw-oc-crow is-mine' : 'fw-oc-crow'}")
    expect(css).toContain('.fw-oc-groups.is-flow .fw-oc-grp-t { display: inline-flex; align-items: center; gap: var(--nds-space-8); font-size: 11.5px; font-weight: var(--nds-font-weight-bold); letter-spacing: 0.06em; text-transform: uppercase;')
    expect(css).toContain('.fw-oc-groups.is-flow .fw-oc-crow-x { display: none; }')
    // A press that names a customer with a long name takes two lines in its row; as high as any small press, under a finger as high as it needs.
    // The same for one that waits: it stands inside the hint that says why.
    expect(css).toMatch(/\.fw-oc-crow-d > \.nds-btn, \.fw-oc-crow-d > \.nds-tooltip > \.nds-btn\[aria-disabled='true'\] \{ min-height: 44px; height: auto; min-width: 0; max-width: 100%;[^}]*white-space: normal;/)
    expect(css).toContain(".fw-oc-groups.is-flow .fw-oc-crow-d > :is(.nds-btn, .nds-tooltip:has(> .nds-btn[aria-disabled='true'])) { flex: none; }")
    expect(css).toMatch(/\.is-flow \.fw-oc-crow-d > \.nds-btn, [^{]*\{ min-height: var\(--nds-control-h-sm\); \}/)
    expect(css).toMatch(/@media \(pointer: coarse\) \{[^}]*\.is-flow \.fw-oc-crow-d > \.nds-btn, [^{]*\{ min-height: 44px; \}/)
    expect(css).toContain('.fw-oc-groups.is-flow .fw-oc-crow.is-mine { border-color: var(--nds-primary); background: var(--nds-primary-soft); }')
    expect(css.slice(css.indexOf('owr-s2-16 (look round 2 M-48'))).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
  it('its words in en AND it', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['owr.waiting.onUs', 'owr.waiting.onCustomer', 'owr.waiting.still', 'owr.waiting.production']) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
