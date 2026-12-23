import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { stateOf, type RefusedScan } from './api'
import { RefusedScanView } from './RefusedScanWindow'

// A window draws in the page's body: here in place, so its words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

const SCAN: RefusedScan = { id: 'r1', code: 'UNKNOWN_BUNDLE', message: 'Server words.', scanned: 'SEED-BN-9999', goodQuantity: 6, scrapQuantity: 1, reworkQuantity: 0, device: { name: 'Seed tablet' }, worker: null, serverTime: '2026-10-30T08:12:00.000Z', discardedAt: null, resolvedByScanId: null, resolvedByRequestId: null }
const none = () => undefined
const draw = (scan: RefusedScan, locale: 'en' | 'it' = 'en') => textOf(render(createElement(RefusedScanView, { read: { status: 'ready', scan }, busy: false, failed: false, onAway: none, onClose: none, onRetry: none }), locale))

describe('a refused scan in the office', () => {
  it('it waits, was put away, or the same scan went through later', () => {
    expect([stateOf(SCAN), stateOf({ ...SCAN, discardedAt: 'x' }), stateOf({ ...SCAN, resolvedByRequestId: 'q' })]).toEqual(['WAITS', 'AWAY', 'WENT_THROUGH'])
  })

  it('says why in the reader\'s language, what was sent and from where; one press puts it away, only while it waits', () => {
    const words = draw(SCAN)
    for (const said of ['This is not a bundle ticket of this site.', 'SEED-BN-9999', 'Seed tablet', '6 good · 0 to repair · 1 scrap', 'Put it away', 'Were the pieces made?']) expect(words).toContain(said)
    expect(draw(SCAN, 'it')).toContain('Mettila via')
    expect(draw(SCAN, 'it')).not.toContain('This is not a bundle')
    // A code the page has no words for says the server's; nobody is named where the site names nobody.
    expect(draw({ ...SCAN, code: 'MADE_UP' })).toContain('Server words.')
    expect(words).not.toContain('Who')
    expect(draw({ ...SCAN, discardedAt: '2026-10-30T09:00:00.000Z' })).not.toContain('Put it away')
  })
})
