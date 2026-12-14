/** ISR v2 ST-2 — the sync chip: one state, worst first (S14), the dot in the chip's tone, sections from the server. */
import { describe, expect, it } from 'vitest'
import { syncChip, syncSections, syncShort, type SyncStatus } from './syncChipModel'

const NOW = Date.parse('2026-12-14T10:42:00Z')

const ok = (): SyncStatus => ({
  amazonFbaCron: { configured: true, enabled: true, lastReconciliationAt: '2026-12-14T10:30:00Z', lastReconciliationDelta: 0 },
  panEu: { enabledIntent: false, adapterWired: false, silentSkipRisk: false },
  ebay: { credentialsConfigured: true, realApiEnabled: true, silentDriftRisk: false },
  reservationSweep: { scheduled: true, lastRunAt: '2026-12-14T10:40:00Z', lastReleasedCount: 0 },
  outboundQueue: { pending: 0, syncing: 0, failed: 0, synced: 9, oldestPendingAt: null },
})

describe('state priority: failed > silent risk > behind > FBA read off > in step', () => {
  it('in step', () => {
    expect(syncChip(ok(), NOW)).toMatchObject({ state: 'inStep', tone: 'info', words: 'Stock sync · in step' })
  })
  it('FBA read off', () => {
    const s = ok(); s.amazonFbaCron.enabled = false
    expect(syncChip(s, NOW)).toMatchObject({ state: 'fbaOff', tone: 'neutral', words: 'Stock sync · FBA read off' })
  })
  it('behind beats FBA off', () => {
    const s = ok(); s.amazonFbaCron.enabled = false
    s.outboundQueue = { ...s.outboundQueue, pending: 3, oldestPendingAt: '2026-12-14T10:08:00Z' }
    expect(syncChip(s, NOW)).toMatchObject({ state: 'behind', tone: 'warning', words: 'Stock sync · 34 min behind' })
  })
  it('a silent risk beats behind', () => {
    const s = ok(); s.outboundQueue = { ...s.outboundQueue, pending: 3, oldestPendingAt: '2026-12-14T10:08:00Z' }
    s.ebay = { credentialsConfigured: true, realApiEnabled: false, silentDriftRisk: true }
    expect(syncChip(s, NOW)).toMatchObject({ state: 'risk', tone: 'warning', words: 'Stock sync · 1 risk' })
  })
  it('failed beats everything', () => {
    const s = ok(); s.ebay = { credentialsConfigured: true, realApiEnabled: false, silentDriftRisk: true }
    s.outboundQueue = { ...s.outboundQueue, failed: 1 }
    const chip = syncChip(s, NOW)
    expect(chip).toMatchObject({ state: 'failed', tone: 'danger', words: 'Stock sync · 1 failed' })
    expect(syncShort(chip)).toBe('Sync · 1 failed')
  })
  it('a fresh queue is not behind', () => {
    const s = ok(); s.outboundQueue = { ...s.outboundQueue, pending: 2, oldestPendingAt: '2026-12-14T10:38:00Z' }
    expect(syncChip(s, NOW).state).toBe('inStep')
  })
})

describe('popover sections', () => {
  it('states only what the server says (no invented cadence)', () => {
    const s = ok(); s.outboundQueue = { pending: 3, syncing: 0, failed: 1, synced: 2, oldestPendingAt: '2026-12-14T10:38:00Z' }
    const lines = syncSections(s, { sources: [
      { source: 'AMAZON', status: 'live', failed24h: 0 }, { source: 'EBAY', status: 'quiet', failed24h: 1 }, { source: 'SHOPIFY', status: 'never', failed24h: 0 },
    ] }, NOW, (iso) => iso.slice(11, 16))
    expect(lines.map((l) => [l.title, l.line])).toEqual([
      ['Push to channels', '1 failed · 3 waiting · oldest 4 min'],
      ['Push health', 'Amazon ok · eBay 1 failed · Shopify not connected'],
      ['Amazon FBA read', 'last 10:30 · on'],
      ['Reservation sweep', 'on · last 10:40'],
      ['eBay real API', 'on'],
      ['Amazon Pan-EU per centre', 'not connected · per-centre numbers empty'],
    ])
    expect(lines.join(' ')).not.toMatch(/every \d+ min/)
  })
})
