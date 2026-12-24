import { describe, expect, it } from 'vitest'
import { hasMismatch, OUTCOME_WORDS, pushSummary } from './PushResults'
import { neverSent } from './StalenessPill'
import { shownDesign } from './StatusStrip'
import type { PushListingResult } from './types'

const listing = (outcome: PushListingResult['outcome'], warnings: string[] = []): PushListingResult => ({ itemId: '1', parentSku: 'T', lane: 'trading', outcome, themed: true, warnings })

describe('the result of a send, in words', () => {
  it('names only the results there are, and a text that is not the one that was sent', () => {
    expect(pushSummary([listing('revised'), listing('revised'), listing('inventory-managed'), listing('failed')])).toBe('2 changed · 1 to publish in full · 1 failed')
    expect(pushSummary([listing('revised', ['PARITY MISMATCH: 3 bytes'])])).toBe('1 changed · 1 not the same on eBay')
    expect(pushSummary([])).toBe('No listing was changed')
    expect(hasMismatch(listing('revised'))).toBe(false)
  })
  it('no code is a label', () => {
    for (const words of Object.values(OUTCOME_WORDS)) expect(words.label).toMatch(/^[A-Z][^_-]*$/)
  })
})

describe('is the description on eBay the newest', () => {
  it('a description that was never sent is not one that "changed"', () => {
    expect(neverSent({ productId: 'p', stale: true, reasons: ['never pushed since staleness tracking began — freshness unknown until the next push'] })).toBe(true)
    expect(neverSent({ productId: 'p', stale: true, reasons: ['No reviewed delivery is recorded for this account and listing'] })).toBe(true)
    expect(neverSent({ productId: 'p', stale: true, stampedAt: '2026-01-01T00:00:00Z', reasons: ['images changed since last push'] })).toBe(false)
  })
})

describe('which theme the preview shows', () => {
  const base = { savedName: 'Clean', savedVersion: 3, allowPublish: true }
  it('the saved one is named with its version, not as an unsaved draft', () => {
    expect(shownDesign({ ...base, dirty: false, isNew: false })).toEqual({ text: 'Theme: Clean (version 3)', unsaved: false })
  })
  it('changes that are not saved say so, and what a send would take', () => {
    expect(shownDesign({ ...base, dirty: true, isNew: false }).text).toBe('You see changes that are not saved. A send takes Clean (version 3).')
    expect(shownDesign({ ...base, dirty: true, isNew: false, allowPublish: false }).text).toBe('You see changes that are not saved.')
    expect(shownDesign({ ...base, dirty: true, isNew: true }).unsaved).toBe(true)
  })
})
