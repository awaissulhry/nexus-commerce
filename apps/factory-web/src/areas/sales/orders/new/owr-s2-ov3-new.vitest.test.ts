import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canOf, MANUAL_PREVIEW, TODAY } from '../_demo/fixtures'
import { confirmHeld, previewStopsOf } from './new-model'

/**
 * owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A15, A16, A17, A18; the override kit) — the typed New order: a blocked or archived
 * customer, a hold, a PO number or a delivery address to follow are the preview's problems now (no longer a failed preview), said in
 * the API's own words; those this person may pass (`override/<CODE>`) never hold "Confirm order" (its 409 asks why in the ONE window),
 * one this person may not pass (`check/<CODE>`) holds it as before.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const draft = { lines: [{ key: 'a', lineId: null, styleId: 's1', colourwayId: 'c1', sizes: { '48': 2 }, price: '', locked: false }], requestedDate: '', promiseDate: '', internalNote: '' }
const preview = (problems: { path: string; message: string }[]) => ({ phase: 'ready' as const, value: { ...MANUAL_PREVIEW, ok: false, order: null, problems }, problem: null })
const BLOCKED = { path: 'override/PARTY_BLOCKED', message: 'Seed Racing S.r.l. is blocked: no order is taken from it until it is active again.' }
const LATER = { path: 'override/ADDRESS_LATER', message: 'The customer has no default delivery address: add one or choose it, or go on and give it later (the shipment asks for it).' }

describe('owr-s2-ov3: the typed New order — the customer\'s stops are problems the press may pass', () => {
  it('passable stops leave "Confirm order" free; a stop this person may not pass holds it', () => {
    expect(confirmHeld({ can: canOf('sales'), draft, preview: preview([BLOCKED, LATER]), today: TODAY, busy: false })).toBeNull()
    expect(confirmHeld({ can: canOf('sales'), draft, preview: preview([LATER, { path: 'check/ACCOUNT_ON_HOLD', message: 'SEED is on hold.' }]), today: TODAY, busy: false })?.key).toBe('newOrder.held.problems')
  })

  it('the kit\'s stops are said in the API\'s words, each once; the rest by their place as before', () => {
    const split = previewStopsOf([BLOCKED, LATER, { ...LATER }, { path: 'check/ACCOUNT_ON_HOLD', message: 'SEED is on hold.' }, { path: 'body/lines/0/unitPrice', message: 'Type its price.' }])
    expect(split.stops).toEqual([BLOCKED.message, LATER.message, 'SEED is on hold.'])
    expect(split.rest).toEqual([{ path: 'body/lines/0/unitPrice', message: 'Type its price.' }])
    const view = read('./view/NewOrderView.tsx')
    expect(view).toContain('const problems = issuePhrases(split.rest, label)')
    expect(view).toContain('{split.stops.map((words) => (')
  })
})
